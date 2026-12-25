import type { People } from '@agent-access/client'
import {
  atLeast,
  carryOut,
  type Due,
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
  openForm,
  passesAll,
  type RawEdit,
  type Refusal,
  recordId,
  refuse,
  request,
  type Script,
  type ScriptAnswer,
  submission,
  tryOut,
} from '@agent-tables/engine'
import type { z } from 'zod'
import { isQuiet } from './ai.ts'
import type { Bases } from './bases.ts'
import { ChangeHooks, type hookInput } from './change-hooks.ts'
import type { Clock } from './clock.ts'
import { Connections, type connectionInput } from './connections.ts'
import type { Crowd } from './crowd.ts'
import type { Mail } from './mail.ts'
import type { Actor } from './people.ts'
import { Runs } from './runs.ts'
import { planOf, Schedules } from './schedules.ts'
import { Answers, Scripts } from './scripts.ts'
import { Sends } from './sends.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'
import { Webhooks } from './webhooks.ts'

const answersAMinute = 60,
  callsAMinute = 60,
  runsAMinute = 300,
  triesAMinute = 60
/** How long the steps of one run may hold up the server, in milliseconds. */
const longestRun = 3_000
const mostPressed = 1_000
/** Runs of one base that wait for their scripts, and how often one is started again after the server stopped. */
const mostScriptRuns = 100,
  mostStarts = 3
/** Looks at the clock at least this often, in case it was set or the machine slept. */
const lookEvery = 60_000
const tooManyTries = () => refuse('too_many', `Scripts of a base are tried at most ${triesAMinute} times a minute`)
const noWebhook = () => refuse('not_there', 'There is no such webhook, or its secret is wrong')

const notAll = () =>
  refuse('not_allowed', 'Not all of this base is open to you, so you cannot set up its workflows. Ask an owner')
type Listed = ReturnType<Runs['list']>[number]
const withoutSteps = (run: Listed): Listed => ({
  ...run,
  records: 0,
  problem: run.problem === null ? null : 'Something went wrong. An owner can see what',
  steps: [],
  waiting: 0,
})

interface Claimed {
  readonly id: string
  readonly started: number
  /** Notes that whatever set the run off is taken care of. */
  readonly claim: () => void
}

/** Runs workflows after changes, at set times, for webhooks and by hand, and takes in forms. */
export class Automation {
  readonly #store: Store
  readonly #bases: Bases
  readonly #clock: Clock
  readonly #runs: Runs
  readonly #sends: Sends
  readonly #schedules: Schedules
  readonly #webhooks: Webhooks
  readonly #connections: Connections
  readonly #hooks: ChangeHooks
  readonly #scripts = new Scripts()
  /** The run of each base that is last in line. */
  readonly #turns = new Map<string, Promise<void>>()
  #isClosed = false
  /** The hosts that "send" steps may send to. */
  readonly sendTo: readonly string[]
  readonly canMail: boolean
  readonly #counts = new Map<string, { count: number; until: number }>()
  #callOff = (): void => undefined
  constructor(
    {
      store,
      bases,
      crowd,
      people,
      clock,
    }: {
      readonly store: Store
      readonly bases: Bases
      readonly crowd: Crowd
      readonly people: People
      readonly clock: Clock
    },
    sendTo: readonly string[],
    mail?: Mail,
  ) {
    this.#store = store
    this.#bases = bases
    this.#clock = clock
    this.sendTo = sendTo
    this.canMail = mail !== undefined
    this.#runs = new Runs(store, clock)
    this.#schedules = new Schedules(store, clock)
    this.#webhooks = new Webhooks(store)
    this.#connections = new Connections(store)
    this.#hooks = new ChangeHooks(
      { store, clock, sendTo },
      async (base, person) => {
        await crowd.load(base)
        return this.#mayHear(base, person)
      },
      () => this.#look(),
    )
    this.#sends = new Sends(
      {
        store,
        runs: this.#runs,
        clock,
        connections: this.#connections,
        mail,
        sendTo,
        addressOf: async (base, person) => {
          await crowd.load(base)
          return bases.roleOf(base, person) === undefined ? undefined : (await people.identity(person))?.person.email
        },
      },
      (base, workflow) => bases.whole(base).base.workflows[workflow]?.on === true,
      () => this.#look(),
    )
    bases.watch((base, change, before, after) => {
      if (change.puts.some(({ at }) => at.startsWith('workflows/'))) {
        this.#schedules.follow(base, after)
        this.#lookSoon()
      }
      if (this.#hooks.note(base, change, before, after)) this.#lookSoon()
      // What a workflow writes sets off nothing, so two of them cannot keep each other going.
      if (isQuiet(change) || change.undoes !== undefined) return
      const found = due(before, after, change)
      for (const one of found) this.#run(base, one)
      if (found.length > 0) this.#look()
    })
    // What was missed or still waits from before the server stopped.
    this.#callOff = clock.after(0, () => {
      for (const { id, base } of store.all('SELECT id, base FROM script_runs ORDER BY rowid'))
        void this.#afterOthers(String(base), String(id))
      this.#look()
    })
  }
  /** Text from an address on one of the hosts that may be sent to. */
  readFrom(base: string, url: string): Promise<string | Refusal> {
    return this.#sends.read(base, url)
  }
  close(): void {
    this.#isClosed = true
    this.#callOff()
    this.#sends.close()
    this.#hooks.close()
    this.#scripts.close()
  }
  /** Runs the schedules that are due, starts what is to be sent, and waits for the next of either. */
  #look(): void {
    try {
      for (const one of this.#schedules.due()) this.#runSchedule(one.base, one.workflow)
      this.#sends.start()
      this.#hooks.start()
    } catch (error) {
      console.error('Workflows could not be looked after:', error)
    }
    this.#wait()
  }
  /** After the work at hand, so that who made a change need not wait. */
  #lookSoon(): void {
    this.#callOff()
    this.#callOff = this.#clock.after(0, () => this.#look())
  }
  #wait(): void {
    this.#callOff()
    const next =
      Math.min(this.#schedules.next() ?? Infinity, this.#sends.next() ?? Infinity, this.#hooks.next() ?? Infinity) -
      this.#clock.now()
    this.#callOff = this.#clock.after(Math.max(0, Math.min(next, lookEvery)), () => this.#look())
  }
  #runSchedule(base: string, id: string): void {
    try {
      const { base: now } = this.#bases.whole(base),
        workflow = now.workflows[id]
      if (workflow === undefined || planOf(workflow) === undefined) this.#schedules.follow(base, now)
      else this.#run(base, { workflow, records: [] }, () => this.#schedules.moveOn(base, workflow))
    } catch (error) {
      console.error(`The schedule of workflow ${id} could not run:`, error)
    }
  }

  /**
   * Runs a workflow and saves what it did, what it still has to send and that it ran in one step, so a
   * restart in between neither loses nor repeats any of it. Gives the ID of the run.
   */
  #run(base: string, one: Due, claim: () => void = () => undefined): string | Refusal {
    const { workflow, records } = one,
      started = this.#clock.now(),
      id = newId('n_')
    const leaveOut = (problem: string, isNoted: boolean): Refusal => {
      claim()
      if (isNoted)
        this.#runs.add(base, { id, workflow: workflow.id, records: records.length, problem, steps: [] }, started)
      return refuse('too_many', problem)
    }
    const count = this.#count(`runs ${base}`)
    if (count > runsAMinute)
      return leaveOut(
        `Workflows of this base run at most ${runsAMinute} times a minute. This one and those after it were left out`,
        count === runsAMinute + 1,
      )
    if (!hasScripts(workflow)) {
      this.#carryOut(base, one, { id, started, claim })
      return id
    }
    const waiting = Number(this.#store.one('SELECT count(*) AS count FROM script_runs WHERE base = ?', base)?.count)
    if (waiting >= mostScriptRuns)
      return leaveOut(`${waiting} runs with scripts are waiting already, so this one was left out`, true)
    this.#store.together(() => {
      claim()
      this.#store.run('INSERT INTO script_runs VALUES (?, ?, ?, ?, 0)', id, base, JSON.stringify(one), started)
    })
    void this.#afterOthers(base, id)
    return id
  }
  /**
   * Carries out one run, unless there are scripts to run first: then nothing happens, and it gives those. Without
   * `answer`, there are none.
   */
  #carryOut(
    base: string,
    one: Due,
    { id, started, claim, answer }: Claimed & { readonly answer?: Answers['answer'] },
  ): readonly Script[] | undefined {
    const { workflow, records } = one,
      about = { id, workflow: workflow.id, records: records.length }
    try {
      return this.#store.together(() => {
        const until = performance.now() + longestRun,
          by = `workflow ${workflow.id}`,
          author = { by, byName: workflow.name, via: 'workflow', session: 'workflow' } as const
        const context = {
          id: idsFrom(id),
          by,
          byName: workflow.name,
          isOwner: false,
          now: new Date(started).toISOString(),
        }
        const done = carryOut(this.#bases.whole(base).base, one, context, {
          isLate: () => performance.now() > until,
          ...(answer === undefined ? {} : { answer }),
        })
        if (done.wants !== undefined) return done.wants
        claim()
        const problem = done.problem ?? this.#sends.tooMany(base, done.sends),
          sends = problem === undefined ? done.sends : []
        this.#runs.add(
          base,
          { ...about, problem, steps: done.steps },
          started,
          sends.map(({ step }) => step),
        )
        this.#sends.add(base, workflow.id, id, sends)
        if (problem !== undefined || done.puts.length === 0) return undefined
        const says = `Workflow: ${workflow.name}`,
          written = this.#bases.write(author, base, { changeId: id, says }, () => done)
        if (!isRefusal(written)) return undefined
        this.#sends.drop(id)
        this.#runs.fail(id, written.message)
        return undefined
      })
    } catch (error) {
      console.error(`Workflow ${workflow.id} failed:`, error)
      claim()
      this.#runs.add(base, { ...about, problem: 'Something went wrong on the server', steps: [] }, started)
      return undefined
    }
  }
  /**
   * Runs with scripts wait in the database and take turns, one base at a time. The scripts run in a thread of their
   * own while the server goes on, and then the run starts over with what they gave. It sees the base as it is then.
   */
  #afterOthers(base: string, id: string): Promise<void> {
    const mine = (this.#turns.get(base) ?? Promise.resolve())
      .then(() => this.#runScripts(base, id))
      .catch((error: unknown) => console.error(`Run ${id} could not be finished:`, error))
    this.#turns.set(base, mine)
    void mine.then(() => {
      if (this.#turns.get(base) === mine) this.#turns.delete(base)
      if (!this.#isClosed) this.#look()
    })
    return mine
  }
  async #runScripts(base: string, id: string): Promise<void> {
    if (this.#isClosed) return
    const row = this.#store.one('SELECT due, started, tries FROM script_runs WHERE id = ?', id)
    if (row === undefined) return
    const due = JSON.parse(String(row.due)) as Due,
      { workflow } = due,
      started = Number(row.started),
      claim = () => void this.#store.run('DELETE FROM script_runs WHERE id = ?', id)
    const open = this.#bases.wholeOpen(base)
    if (open === undefined) return claim()
    const giveUp = (problem: string) => {
      this.#runs.add(base, { id, workflow: workflow.id, records: due.records.length, problem, steps: [] }, started)
      claim()
    }
    if (Number(row.tries) >= mostStarts) return giveUp('The server stopped each time while this ran')
    // They may have been deleted while this waited.
    const rows = open.base.tables[workflow.table]?.records ?? {},
      one = { ...due, records: due.records.filter((record) => rows[record] !== undefined) }
    if (due.records.length > 0 && one.records.length === 0) return giveUp('The records were deleted before it ran')
    this.#store.run('UPDATE script_runs SET tries = tries + 1 WHERE id = ?', id)
    const answers = new Answers(this.#scripts)
    for (;;) {
      const wants = this.#carryOut(base, one, { id, started, claim, answer: answers.answer })
      if (wants === undefined) return
      await answers.find(wants)
      if (this.#isClosed) return
    }
  }
  /** What workflows did. Somebody who does not see all of the base only learns when, not what or on how many records. */
  runs(actor: Actor, base: string) {
    const now = this.#bases.open(actor, base)
    if (isRefusal(now)) return now
    const all = this.#runs.list(base)
    return !now.limited
      ? all
      : all.flatMap((run) => (now.base.workflows[run.workflow] === undefined ? [] : [withoutSteps(run)]))
  }

  /** Runs a workflow by hand, on records that somebody chose. */
  async press(actor: Actor, base: string, key: string, records: readonly string[]) {
    const open = this.#bases.open(actor, base, 'editor')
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
      const row = recordId.safeParse(id).success ? table?.records[id] : undefined
      if (table === undefined || row === undefined)
        return refuse('not_there', `There is no record ${id} in ${table?.name ?? 'the table of this workflow'}`)
      if (!passesAll(now, table, row, workflow.filter))
        return refuse('invalid', `The record ${id} does not pass the rules of ${workflow.name}`)
    }
    const run = this.#run(base, { workflow, records: chosen })
    if (isRefusal(run)) return run
    this.#look()
    // It is the last in line, if it has scripts.
    if (hasScripts(workflow)) await this.#turns.get(base)
    const did = this.#runs.list(base).find(({ id }) => id === run)
    return did === undefined ? {} : open.limited ? withoutSteps(did) : did
  }
  /** What a workflow would do for one record, or with this JSON from a webhook. Nothing is saved or sent. */
  async tryOut(actor: Actor, base: string, key: string, record: string | undefined, data: Json | undefined) {
    const open = this.#bases.open(actor, base)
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
  #mayBuild(actor: Actor, base: string): Refusal | undefined {
    const open = this.#bases.open(actor, base, 'editor')
    return isRefusal(open) ? open : open.limited ? notAll() : undefined
  }
  /** Runs scripts for a page that tries a workflow somebody has not saved yet. */
  async runScripts(
    actor: Actor,
    base: string,
    scripts: readonly Script[],
  ): Promise<{ answers: readonly ScriptAnswer[] } | Refusal> {
    const no = this.#mayBuild(actor, base)
    if (no !== undefined) return no
    if (this.#count(`tries ${base}`) > triesAMinute) return tooManyTries()
    const answers = new Answers(this.#scripts)
    await answers.find(scripts)
    return { answers: scripts.map((script) => answers.answer(script) ?? { problem: 'It did not run' }) }
  }

  /** The address that sets a workflow off, with a new secret in it. Nobody can read it again. */
  makeWebhook(actor: Actor, base: string, key: string, origin: string) {
    const now = this.#bases.open(actor, base, 'editor')
    if (isRefusal(now)) return now
    if (now.limited) return notAll()
    const workflow = find('workflow', now.base.workflows, key)
    if (isRefusal(workflow)) return workflow
    if (workflow.when !== 'webhook') return refuse('invalid', `${workflow.name} is not set off by a webhook`)
    const secret = this.#webhooks.make(base, workflow.id, this.#clock.now())
    return { address: `${origin}/v1/hooks/${base}/${workflow.id}/${secret}` }
  }
  /** Whether a call may come in. A wrong base, workflow or secret all get the same answer. */
  opens(base: string, workflow: string, secret: string): Refusal | undefined {
    if (!this.#webhooks.opens(base, workflow, secret)) return noWebhook()
    return this.#count(`webhook ${base}/${workflow}`) > callsAMinute
      ? refuse('too_many', `This webhook takes ${callsAMinute} calls a minute`)
      : undefined
  }
  /** The caller has checked the secret. */
  call(base: string, id: string, data: Json): Refusal | undefined {
    const workflow = this.#bases.wholeOpen(base)?.base.workflows[id]
    if (workflow?.when !== 'webhook' || !workflow.on) return refuse('not_there', 'This workflow is off')
    const run = this.#run(base, { workflow, records: [], data })
    if (isRefusal(run)) return run
    this.#look()
    return undefined
  }

  /** Keeps a header with a key or password for one host, or takes it away. */
  setSecret(actor: Actor, base: string, host: string, name: string, value: string | null): Refusal | undefined {
    const no = this.#mayBuild(actor, base)
    if (no !== undefined) return no
    if (!this.sendTo.includes(host))
      return refuse('invalid', `This server does not send to ${host}. Its owner can allow that with SEND_TO`)
    const read = headerName.safeParse(name)
    if (!read.success) return refuse('invalid', `${name}: ${read.error.issues[0]?.message}`)
    if (value !== null && !/^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(value))
      return refuse('invalid', 'The value of a header is one line of plain letters, digits and signs')
    if (value !== null && this.#sends.secrets(base).length >= 100)
      return refuse('too_large', 'A base keeps at most 100 secret headers')
    this.#sends.setSecret(base, host, name, value)
    return undefined
  }
  /** Which webhooks have a secret, and which headers and connections are kept, without what is secret in them. */
  secrets(actor: Actor, base: string) {
    const open = this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    if (open.limited) return { webhooks: [], headers: [], connections: [] }
    return {
      webhooks: this.#webhooks.list(base),
      headers: this.#sends.secrets(base),
      connections: this.#connections.list(base).map((one) => ({ ...one, allowed: this.sendTo.includes(one.host) })),
    }
  }
  /** Everything a workflow of this base can reach. */
  reach(actor: Actor, base: string) {
    const kept = this.secrets(actor, base)
    if (isRefusal(kept)) return kept
    const { connections, headers } = kept
    return { connections, secretHeaders: headers, sendTo: this.sendTo, canEmail: this.canMail, apps: describeApps() }
  }
  setConnection(actor: Actor, base: string, given: z.output<typeof connectionInput>): Refusal | undefined {
    return this.#mayBuild(actor, base) ?? this.#connections.set(base, given, this.#clock.now())
  }
  removeConnection(actor: Actor, base: string, name: string): Refusal | undefined {
    const no = this.#mayBuild(actor, base)
    if (no !== undefined) return no
    return this.#connections.remove(base, name)
      ? undefined
      : refuse('not_there', `There is no connection called ${name} in this base`)
  }

  /**
   * Whether somebody may have the changes of a base sent to a program. The reports hold every field and record, so
   * somebody who sees only a part of the base gets none. It is asked again before each report.
   */
  #mayHear(base: string, person: string): Refusal | undefined {
    const seen = this.#bases.seen(base, person)
    if (seen === undefined || !atLeast(seen.role, 'editor'))
      return refuse('not_allowed', 'Only editors can have changes sent to a program')
    return seen.limited ? notAll() : undefined
  }
  addChangeHook(actor: Actor, base: string, asked: z.output<z.ZodObject<typeof hookInput>>) {
    const open = this.#bases.open(actor, base, 'editor')
    if (isRefusal(open)) return open
    return open.limited ? notAll() : this.#hooks.add(actor, base, open.base, asked)
  }
  changeHooks(actor: Actor, base: string) {
    const open = this.#bases.open(actor, base)
    return isRefusal(open) ? open : { hooks: open.limited ? [] : this.#hooks.list(base, open.base) }
  }
  removeChangeHook(actor: Actor, base: string, hook: string): Refusal | undefined {
    return this.#mayBuild(actor, base) ?? this.#hooks.remove(base, hook)
  }

  #write(base: string, by: string, byName: string, says: string, edits: readonly RawEdit[]) {
    const changeId = newId('')
    return this.#bases.write({ by, byName, via: 'form', session: 'form' }, base, { changeId, says }, ({ base: now }) =>
      request(
        now,
        edits,
        { id: idsFrom(changeId), by, byName, isOwner: false, now: new Date(this.#clock.now()).toISOString() },
        'editor',
      ),
    )
  }

  /** The caller checks the password, if it has one. */
  form(base: string, id: string) {
    const held = this.#bases.wholeOpen(base)
    if (held === undefined || !this.#bases.mayBePublic(base))
      return refuse('not_there', 'This form is closed, or the link is wrong')
    const open = openForm(held.base, id),
      kept = held.base.forms[id]
    if (isRefusal(open) || kept === undefined) return open
    return endOf(kept, this.#answers(base, id), new Date(this.#clock.now()).toISOString()) ?? open
  }
  /** How often a form was sent, whatever became of its records. */
  #answers(base: string, form: string): number {
    const row = this.#store.one('SELECT COUNT(*) AS sent FROM changes WHERE base = ? AND by = ?', base, `form ${form}`)
    return Number(row?.['sent'] ?? 0)
  }
  /** Anyone with the link can send a form, so each form takes only so many a minute. */
  submit(base: string, id: string, answers: FormAnswers): Refusal | undefined {
    const open = this.form(base, id)
    if (isRefusal(open)) return open
    const edit = submission(open, answers)
    if (isRefusal(edit)) return edit
    if (this.#count(`form ${base}/${id}`) > answersAMinute)
      return refuse('too_many', 'Many people are sending this form. Try again in a minute')
    const { name } = open.form
    const done = this.#write(base, `form ${id}`, name, `Form: ${name}`, [edit])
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
