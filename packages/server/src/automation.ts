import {
  type Answers,
  carryOut,
  type Due,
  due,
  endOf,
  find,
  headerName,
  idsFrom,
  isRefusal,
  type Json,
  openForm,
  passesAll,
  type RawEdit,
  type Refusal,
  recordId,
  refuse,
  request,
  submission,
  tryOut,
} from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Actor } from './people.ts'
import { Runs } from './runs.ts'
import { planOf, Schedules } from './schedules.ts'
import { Sends } from './sends.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'
import { Webhooks } from './webhooks.ts'

const answersAMinute = 60,
  callsAMinute = 60,
  runsAMinute = 300
/** How long the steps of one run may hold up the server, in milliseconds. */
const longestRun = 3_000
const mostPressed = 1_000
/** Looks at the clock at least this often, in case it was set or the machine slept. */
const lookEvery = 60_000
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

/** Runs workflows after changes, at set times, for webhooks and by hand, and takes in forms. */
export class Automation {
  readonly #store: Store
  readonly #bases: Bases
  readonly #clock: Clock
  readonly #runs: Runs
  readonly #sends: Sends
  readonly #schedules: Schedules
  readonly #webhooks: Webhooks
  /** The hosts that "send" steps may send to. */
  readonly sendTo: readonly string[]
  readonly #counts = new Map<string, { count: number; until: number }>()
  #callOff = (): void => undefined
  constructor(store: Store, bases: Bases, sendTo: readonly string[], clock: Clock) {
    this.#store = store
    this.#bases = bases
    this.#clock = clock
    this.sendTo = sendTo
    this.#runs = new Runs(store, clock)
    this.#schedules = new Schedules(store, clock)
    this.#webhooks = new Webhooks(store)
    this.#sends = new Sends(
      { store, runs: this.#runs, clock },
      sendTo,
      (base, workflow) => bases.whole(base).base.workflows[workflow]?.on === true,
      () => this.#look(),
    )
    bases.watch((base, change, before, after) => {
      if (change.puts.some(({ at }) => at.startsWith('workflows/'))) {
        this.#schedules.follow(base, after)
        this.#wait()
      }
      // What a workflow writes sets off nothing, so two of them cannot keep each other going.
      if (change.via === 'workflow' || change.undoes !== undefined) return
      const found = due(before, after, change)
      for (const one of found) this.#run(base, one)
      if (found.length > 0) this.#look()
    })
    // What was missed or still waits from before the server stopped.
    this.#callOff = clock.after(0, () => this.#look())
  }
  close(): void {
    this.#callOff()
    this.#sends.close()
  }
  /** Runs the schedules that are due, starts what is to be sent, and waits for the next of either. */
  #look(): void {
    try {
      for (const one of this.#schedules.due()) this.#runSchedule(one.base, one.workflow)
      this.#sends.start()
    } catch (error) {
      console.error('Workflows could not be looked after:', error)
    }
    this.#wait()
  }
  #wait(): void {
    this.#callOff()
    const next = Math.min(this.#schedules.next() ?? Infinity, this.#sends.next() ?? Infinity) - this.#clock.now()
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
    const about = { id, workflow: workflow.id, records: records.length }
    const count = this.#count(`runs ${base}`)
    if (count > runsAMinute) {
      claim()
      const problem = `Workflows of this base run at most ${runsAMinute} times a minute. This one and those after it were left out`
      if (count === runsAMinute + 1) this.#runs.add(base, { ...about, problem, steps: [] }, started)
      return refuse('too_many', problem)
    }
    try {
      this.#store.together(() => {
        claim()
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
        const done = carryOut(this.#bases.whole(base).base, one, context, { isLate: () => performance.now() > until }),
          problem = done.problem ?? this.#sends.tooMany(base, done.sends),
          sends = problem === undefined ? done.sends : []
        this.#runs.add(
          base,
          { ...about, problem, steps: done.steps },
          started,
          sends.map(({ step }) => step),
        )
        this.#sends.add(base, workflow.id, id, sends)
        if (problem !== undefined || done.puts.length === 0) return
        const says = `Workflow: ${workflow.name}`,
          written = this.#bases.write(author, base, { changeId: id, says }, () => done)
        if (!isRefusal(written)) return
        this.#sends.drop(id)
        this.#runs.fail(id, written.message)
      })
    } catch (error) {
      console.error(`Workflow ${workflow.id} failed:`, error)
      claim()
      this.#runs.add(base, { ...about, problem: 'Something went wrong on the server', steps: [] }, started)
    }
    return id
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
  press(actor: Actor, base: string, key: string, records: readonly string[]) {
    const open = this.#bases.open(actor, base, 'editor')
    if (isRefusal(open)) return open
    const now = open.base,
      workflow = find('workflow', now.workflows, key)
    if (isRefusal(workflow)) return workflow
    if (workflow.when !== 'pressed') return refuse('invalid', `${workflow.name} runs by itself, not by hand`)
    if (!workflow.on) return refuse('invalid', `${workflow.name} is off. Turn it on first`)
    const table = now.tables[workflow.table],
      chosen = [...new Set(records)]
    if (chosen.length === 0) return refuse('invalid', 'Choose at least one record')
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
    const did = this.#runs.list(base).find(({ id }) => id === run)
    return did === undefined ? {} : open.limited ? withoutSteps(did) : did
  }
  /** What a workflow would do for one record, or with this JSON from a webhook. Nothing is saved or sent. */
  tryOut(actor: Actor, base: string, key: string, record: string | undefined, data: Json | undefined) {
    const now = this.#bases.open(actor, base)
    if (isRefusal(now)) return now
    const workflow = find('workflow', now.base.workflows, key)
    if (isRefusal(workflow)) return workflow
    const until = performance.now() + longestRun
    return tryOut(
      now.base,
      workflow,
      { record, data },
      { now: new Date(this.#clock.now()).toISOString(), isLate: () => performance.now() > until },
    )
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
    const now = this.#bases.open(actor, base, 'editor')
    if (isRefusal(now)) return now
    if (now.limited) return notAll()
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
  /** Which webhooks have a secret, and which headers are kept, without any of them. */
  secrets(actor: Actor, base: string) {
    const now = this.#bases.open(actor, base)
    if (isRefusal(now)) return now
    return now.limited
      ? { webhooks: [], headers: [] }
      : { webhooks: this.#webhooks.list(base), headers: this.#sends.secrets(base) }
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

  form(base: string, id: string) {
    const held = this.#bases.wholeOpen(base)
    if (held === undefined) return refuse('not_there', 'This form is closed, or the link is wrong')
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
  submit(base: string, id: string, answers: Answers): Refusal | undefined {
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
