import type { People } from '@agent-access/client'
import type { Sql } from '@agent-kit/database'
import {
  atLeast,
  describeApps,
  due,
  endOf,
  type Answers as FormAnswers,
  find,
  hasScripts,
  headerName,
  idsFrom,
  isRefusal,
  type Json,
  needsRecord,
  type OpenForm,
  openForm,
  passesAll,
  type Refusal,
  recordId,
  refuse,
  request,
  type Script,
  type ScriptAnswer,
  submission,
  tryOut,
} from '@agent-tables/engine'
import { explain, strictly } from '@agent-tables/engine/schema'
import { Result, type Schema } from 'effect'
import { isQuiet } from './ai.ts'
import { Alarm } from './alarm.ts'
import type { Bases } from './bases.ts'
import { ChangeHooks, type hookInput } from './change-hooks.ts'
import type { Clock } from './clock.ts'
import { Connections, type connectionInput } from './connections.ts'
import type { Crowd } from './crowd.ts'
import type { Going } from './going.ts'
import type { Mail } from './mail.ts'
import type { Actor } from './people.ts'
import { newId } from './rules/tokens.ts'
import { longestRun, Runner } from './runner.ts'
import { Runs } from './runs.ts'
import { planOf, Schedules } from './schedules.ts'
import { Answers, Scripts } from './scripts.ts'
import { Sends } from './sends.ts'
import type { Database } from './store.ts'
import type { Turns } from './turns.ts'
import { Webhooks } from './webhooks.ts'

const answersAMinute = 60,
  callsAMinute = 60,
  triesAMinute = 60
const mostPressed = 1_000
const tooManyTries = () => refuse('too_many', `Scripts of a base are tried at most ${triesAMinute} times a minute`)
const noWebhook = () => refuse('not_there', 'There is no such webhook, or its secret is wrong')

const notAll = () =>
  refuse('not_allowed', 'Not all of this base is open to you, so you cannot set up its workflows. Ask an owner')
type Listed = Awaited<ReturnType<Runs['list']>>[number]
const withoutSteps = (run: Listed): Listed => ({
  ...run,
  records: 0,
  problem: run.problem === null ? null : 'Something went wrong. An owner can see what',
  steps: [],
  waiting: 0,
})

/** Runs workflows after changes, at set times, for webhooks and by hand, and takes in forms. */
export class Automation {
  readonly #db: Database
  readonly #bases: Bases
  readonly #clock: Clock
  readonly #runs: Runs
  readonly #sends: Sends
  readonly #schedules: Schedules
  readonly #webhooks: Webhooks
  readonly #connections: Connections
  readonly #hooks: ChangeHooks
  readonly #scripts = new Scripts()
  readonly #runner: Runner
  readonly #alarm: Alarm
  /** The hosts that "send" steps may send to. */
  readonly sendTo: readonly string[]
  readonly canMail: boolean
  readonly #callOff: () => void
  readonly #counts = new Map<string, { count: number; until: number }>()
  constructor(
    {
      db,
      turns,
      bases,
      crowd,
      people,
      clock,
      going,
    }: {
      readonly db: Database
      readonly turns: Turns
      readonly bases: Bases
      readonly crowd: Crowd
      readonly people: People
      readonly clock: Clock
      readonly going: Going
    },
    sendTo: readonly string[],
    mail?: Mail,
  ) {
    this.#db = db
    this.#bases = bases
    this.#clock = clock
    this.sendTo = sendTo
    this.canMail = mail !== undefined
    this.#runs = new Runs(db, clock)
    this.#schedules = new Schedules(db, clock)
    this.#webhooks = new Webhooks(db)
    this.#connections = new Connections(db)
    this.#hooks = new ChangeHooks(
      { db, turns, clock, going, sendTo },
      async (base, person) => {
        await crowd.load(base)
        return this.#mayHear(base, person)
      },
      () => void this.#alarm.look(),
    )
    this.#sends = new Sends(
      {
        db,
        runs: this.#runs,
        clock,
        going,
        connections: this.#connections,
        mail,
        sendTo,
        addressOf: async (base, person) => {
          await crowd.load(base)
          const isHere = (await bases.rolesOf(base, [person])).has(person)
          return isHere ? (await people.identity(person))?.person.email : undefined
        },
      },
      async (base, workflow) => (await bases.whole(base)).base.workflows[workflow]?.on === true,
      () => void this.#alarm.look(),
    )
    this.#runner = new Runner(
      { db, bases, clock, going, runs: this.#runs, sends: this.#sends, scripts: this.#scripts },
      (what) => this.#count(what),
      () => void this.#alarm.look(),
    )
    this.#alarm = new Alarm(
      { clock, going },
      () => this.#look(),
      async () => {
        const next = [await this.#schedules.next(), await this.#sends.next(), await this.#hooks.next()]
        return Math.min(...next.map((one) => one ?? Infinity))
      },
    )
    bases.watch(async (sql, base, change, before, after) => {
      const isPlanned = change.puts.some(({ at }) => at.startsWith('workflows/'))
      if (isPlanned) await this.#schedules.follow(sql, base, after)
      const isReported = await this.#hooks.note(sql, base, change, before, after)
      // What a workflow writes sets off nothing, so two of them cannot keep each other going.
      const found = isQuiet(change) || change.undoes !== undefined ? [] : due(before, after, change)
      if (!isPlanned && !isReported && found.length === 0) return undefined
      return async () => {
        for (const one of found) await this.#runner.run(base, one)
        if (found.length > 0) void this.#alarm.look()
        else this.#alarm.soon()
      }
    })
    // What was missed or still waits from before the server stopped.
    const goOn = async () => {
      await this.#runner.goOn()
      await this.#alarm.look()
    }
    this.#callOff = clock.after(0, () =>
      going.watch(goOn()).catch((error) => console.error('Runs that waited:', error)),
    )
  }
  /** Text from an address on one of the hosts that may be sent to. */
  readFrom(base: string, url: string): Promise<string | Refusal> {
    return this.#sends.read(base, url)
  }
  close(): void {
    this.#callOff()
    this.#alarm.close()
    this.#runner.close()
    this.#sends.close()
    this.#hooks.close()
    this.#scripts.close()
  }
  /** Runs the schedules that are due, and starts what is to be sent. */
  async #look(): Promise<void> {
    try {
      for (const one of await this.#schedules.due()) await this.#runSchedule(one.base, one.workflow)
      await this.#sends.start()
      await this.#hooks.start()
    } catch (error) {
      console.error('Workflows could not be looked after:', error)
    }
  }
  async #runSchedule(base: string, id: string): Promise<void> {
    try {
      const { base: now } = await this.#bases.whole(base),
        workflow = now.workflows[id]
      if (workflow === undefined || planOf(workflow) === undefined)
        await this.#bases.alone(base, async ({ sql }) =>
          this.#schedules.follow(sql, base, (await this.#bases.whole(base, sql)).base),
        )
      else await this.#runner.run(base, { workflow, records: [] }, (sql) => this.#schedules.moveOn(sql, base, workflow))
    } catch (error) {
      console.error(`The schedule of workflow ${id} could not run:`, error)
    }
  }

  /** What workflows did. Somebody who does not see all of the base only learns when, not what or on how many records. */
  async runs(actor: Actor, base: string) {
    const now = await this.#bases.open(actor, base)
    if (isRefusal(now)) return now
    const all = await this.#runs.list(base)
    return !now.limited
      ? all
      : all.flatMap((run) => (now.base.workflows[run.workflow] === undefined ? [] : [withoutSteps(run)]))
  }

  /** Runs a workflow by hand, on records that somebody chose. */
  async press(actor: Actor, base: string, key: string, records: readonly string[]) {
    const open = await this.#bases.open(actor, base, 'editor')
    if (isRefusal(open)) return open
    const now = open.base,
      workflow = find('workflow', now.workflows, key)
    if (isRefusal(workflow)) return workflow
    if (workflow.when !== 'pressed') return refuse('invalid', `${workflow.name} runs by itself, not by hand`)
    if (!workflow.on) return refuse('invalid', `${workflow.name} is off. Turn it on first`)
    const table = now.tables[workflow.table],
      chosen = [...new Set(records)]
    if (chosen.length === 0 && needsRecord(workflow)) return refuse('invalid', 'Choose at least one record')
    if (chosen.length > mostPressed) return refuse('too_large', `Choose at most ${mostPressed} records`)
    for (const id of chosen) {
      const row = Result.isSuccess(strictly(recordId)(id)) ? table?.records[id] : undefined
      if (table === undefined || row === undefined)
        return refuse('not_there', `There is no record ${id} in ${table?.name ?? 'the table of this workflow'}`)
      if (!passesAll(now, table, row, workflow.filter))
        return refuse('invalid', `The record ${id} does not pass the rules of ${workflow.name}`)
    }
    const run = await this.#runner.run(base, { workflow, records: chosen })
    if (isRefusal(run)) return run
    void this.#alarm.look()
    await run.finished
    const did = (await this.#runs.list(base)).find(({ id }) => id === run.id)
    return did === undefined ? {} : open.limited ? withoutSteps(did) : did
  }
  /** What a workflow would do for one record, or with this JSON from a webhook. Nothing is saved or sent. */
  async tryOut(actor: Actor, base: string, key: string, record: string | undefined, data: Json | undefined) {
    const open = await this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    const workflow = find('workflow', open.base.workflows, key)
    if (isRefusal(workflow)) return workflow
    if (hasScripts(workflow) && this.#count(`tries ${base}`) > triesAMinute) return tooManyTries()
    const now = new Date(this.#clock.now()).toISOString(),
      answers = new Answers(this.#scripts)
    for (;;) {
      const until = performance.now() + longestRun
      const tried = tryOut(
        open.base,
        workflow,
        { record, data },
        { now, isLate: () => performance.now() > until, answer: answers.answer },
      )
      if (isRefusal(tried) || tried.wants === undefined) return tried
      await answers.find(tried.wants)
    }
  }
  /** Why somebody may not set up what workflows use. */
  async #mayBuild(actor: Actor, base: string, sql?: Sql): Promise<Refusal | undefined> {
    const open = await this.#bases.open(actor, base, 'editor', sql)
    return isRefusal(open) ? open : open.limited ? notAll() : undefined
  }
  /** Runs scripts for a page that tries a workflow somebody has not saved yet. */
  async runScripts(
    actor: Actor,
    base: string,
    scripts: readonly Script[],
  ): Promise<{ answers: readonly ScriptAnswer[] } | Refusal> {
    const no = await this.#mayBuild(actor, base)
    if (no !== undefined) return no
    if (this.#count(`tries ${base}`) > triesAMinute) return tooManyTries()
    const answers = new Answers(this.#scripts)
    await answers.find(scripts)
    return { answers: scripts.map((script) => answers.answer(script) ?? { problem: 'It did not run' }) }
  }

  /** The address that sets a workflow off, with a new secret in it. Nobody can read it again. */
  async makeWebhook(actor: Actor, base: string, key: string, origin: string) {
    const now = await this.#bases.open(actor, base, 'editor')
    if (isRefusal(now)) return now
    if (now.limited) return notAll()
    const workflow = find('workflow', now.base.workflows, key)
    if (isRefusal(workflow)) return workflow
    if (workflow.when !== 'webhook') return refuse('invalid', `${workflow.name} is not set off by a webhook`)
    const secret = await this.#webhooks.make(base, workflow.id, this.#clock.now())
    return { address: `${origin}/v1/hooks/${base}/${workflow.id}/${secret}` }
  }
  /** Whether a call may come in. A wrong base, workflow or secret all get the same answer. */
  async opens(base: string, workflow: string, secret: string): Promise<Refusal | undefined> {
    if (!(await this.#webhooks.opens(base, workflow, secret))) return noWebhook()
    return this.#count(`webhook ${base}/${workflow}`) > callsAMinute
      ? refuse('too_many', `This webhook takes ${callsAMinute} calls a minute`)
      : undefined
  }
  /** The caller has checked the secret. */
  async call(base: string, id: string, data: Json): Promise<Refusal | undefined> {
    const workflow = (await this.#bases.wholeOpen(base))?.base.workflows[id]
    if (workflow?.when !== 'webhook' || !workflow.on) return refuse('not_there', 'This workflow is off')
    const run = await this.#runner.run(base, { workflow, records: [], data })
    if (isRefusal(run)) return run
    void this.#alarm.look()
    return undefined
  }

  /** Keeps a header with a key or password for one host, or takes it away. */
  async setSecret(
    actor: Actor,
    base: string,
    host: string,
    name: string,
    value: string | null,
  ): Promise<Refusal | undefined> {
    return this.#build(actor, base, async (sql) => {
      if (!this.sendTo.includes(host))
        return refuse('invalid', `This server does not send to ${host}. Its owner can allow that with SEND_TO`)
      const read = strictly(headerName)(name)
      if (Result.isFailure(read)) return refuse('invalid', `${name}: ${explain(read.failure)[0]?.message}`)
      if (value !== null && !/^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(value))
        return refuse('invalid', 'The value of a header is one line of plain letters, digits and signs')
      if (value !== null && (await this.#sends.secrets(base, sql)).length >= 100)
        return refuse('too_large', 'A base keeps at most 100 secret headers')
      await this.#sends.setSecret(sql, base, host, name, value)
      return undefined
    })
  }
  /** Changes what workflows use, in a turn with the base, so that limits hold. */
  #build(actor: Actor, base: string, change: (sql: Sql) => Promise<Refusal | undefined>): Promise<Refusal | undefined> {
    return this.#bases.alone(base, async ({ sql }) => (await this.#mayBuild(actor, base, sql)) ?? (await change(sql)))
  }
  /** Which webhooks have a secret, and which headers and connections are kept, without what is secret in them. */
  async secrets(actor: Actor, base: string) {
    const open = await this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    if (open.limited) return { webhooks: [], headers: [], connections: [] }
    const connections = await this.#connections.list(base)
    return {
      webhooks: await this.#webhooks.list(base),
      headers: await this.#sends.secrets(base),
      connections: connections.map((one) => ({ ...one, allowed: this.sendTo.includes(one.host) })),
    }
  }
  /** Everything a workflow of this base can reach. */
  async reach(actor: Actor, base: string) {
    const kept = await this.secrets(actor, base)
    if (isRefusal(kept)) return kept
    const { connections, headers } = kept
    return { connections, secretHeaders: headers, sendTo: this.sendTo, canEmail: this.canMail, apps: describeApps() }
  }
  setConnection(actor: Actor, base: string, given: typeof connectionInput.Type): Promise<Refusal | undefined> {
    return this.#build(actor, base, (sql) => this.#connections.set(sql, base, given, this.#clock.now()))
  }
  removeConnection(actor: Actor, base: string, name: string): Promise<Refusal | undefined> {
    return this.#build(actor, base, async (sql) =>
      (await this.#connections.remove(sql, base, name))
        ? undefined
        : refuse('not_there', `There is no connection called ${name} in this base`),
    )
  }

  /**
   * Whether somebody may have the changes of a base sent to a program. The reports hold every field and record, so
   * somebody who sees only a part of the base gets none. It is asked again before each report.
   */
  async #mayHear(base: string, person: string): Promise<Refusal | undefined> {
    const seen = (await this.#bases.seen(base, [person])).get(person)
    if (seen === undefined || !atLeast(seen.role, 'editor'))
      return refuse('not_allowed', 'Only editors can have changes sent to a program')
    return seen.limited ? notAll() : undefined
  }
  addChangeHook(actor: Actor, base: string, asked: Schema.Struct.Type<typeof hookInput>) {
    return this.#bases.alone(base, async ({ sql }) => {
      const open = await this.#bases.open(actor, base, 'editor', sql)
      if (isRefusal(open)) return open
      return open.limited ? notAll() : this.#hooks.add(sql, actor, base, open.base, asked)
    })
  }
  async changeHooks(actor: Actor, base: string) {
    const open = await this.#bases.open(actor, base)
    return isRefusal(open) ? open : { hooks: open.limited ? [] : await this.#hooks.list(base, open.base) }
  }
  removeChangeHook(actor: Actor, base: string, hook: string): Promise<Refusal | undefined> {
    return this.#build(actor, base, (sql) => this.#hooks.remove(sql, base, hook))
  }

  /** The caller checks the password, if it has one. */
  async form(base: string, id: string, sql?: Sql) {
    const held = await this.#bases.wholeOpen(base, sql)
    if (held === undefined || !(await this.#bases.mayBePublic(base, sql)))
      return refuse('not_there', 'This form is closed, or the link is wrong')
    const open = openForm(held.base, id),
      kept = held.base.forms[id]
    if (isRefusal(open) || kept === undefined) return open
    return (
      endOf(kept, await this.#answers(sql ?? this.#db, base, id), new Date(this.#clock.now()).toISOString()) ?? open
    )
  }
  /** How often a form was sent, whatever became of its records. */
  async #answers(sql: Sql, base: string, form: string): Promise<number> {
    const row = await sql.one('SELECT count(*) AS sent FROM changes WHERE base = $1 AND by = $2', [
      base,
      `form ${form}`,
    ])
    return Number(row?.sent ?? 0)
  }
  /**
   * Anyone with the link can send a form, so each form takes only so many a minute. `refuses` is asked in the
   * transaction that saves the answer, like whether the form is still open and has not had its last answer.
   */
  async submit(
    base: string,
    id: string,
    answers: FormAnswers,
    refuses: (sql: Sql, open: OpenForm) => Promise<Refusal | undefined>,
  ): Promise<Refusal | undefined> {
    const first = await this.form(base, id)
    if (isRefusal(first)) return first
    const edit = submission(first, answers)
    if (isRefusal(edit)) return edit
    if (this.#count(`form ${base}/${id}`) > answersAMinute)
      return refuse('too_many', 'Many people are sending this form. Try again in a minute')
    const changeId = newId(''),
      by = `form ${id}`,
      byName = first.form.name,
      author = { by, byName, via: 'form', session: 'form' } as const
    const done = await this.#bases.write(author, base, { changeId, says: `Form: ${byName}` }, async (held, sql) => {
      const open = await this.form(base, id, sql)
      if (isRefusal(open)) return open
      const no = await refuses(sql, open)
      if (no !== undefined) return no
      const edit = submission(open, answers)
      if (isRefusal(edit)) return edit
      const now = new Date(this.#clock.now()).toISOString()
      return request(held.base, [edit], { id: idsFrom(changeId), by, byName, isOwner: false, now }, 'editor')
    })
    return isRefusal(done) ? done : undefined
  }
  /** How often something happened in this minute. */
  #count(what: string): number {
    const now = this.#clock.now(),
      before = this.#counts.get(what),
      minute = before === undefined || before.until < now ? { count: 0, until: now + 60_000 } : before
    minute.count++
    if (this.#counts.size > 10_000) this.#counts.clear()
    this.#counts.set(what, minute)
    return minute.count
  }
}
