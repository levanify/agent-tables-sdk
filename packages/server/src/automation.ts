import {
  type Answers,
  type Base,
  type Change,
  due,
  editsOf,
  idsFrom,
  isRefusal,
  messagesOf,
  openForm,
  type RawEdit,
  type Refusal,
  refuse,
  request,
  submission,
} from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

type Message = ReturnType<typeof messagesOf>[number]
const keptRuns = 200
const answersAMinute = 60

/** Runs workflows after each change, and takes in forms. */
export class Automation {
  readonly #store: Store
  readonly #bases: Bases
  /** The hosts that "send" steps may post to. Without this list, a workflow could reach the server's own network. */
  readonly sendTo: readonly string[]
  readonly #sent = new Map<string, { count: number; until: number }>()
  constructor(store: Store, bases: Bases, sendTo: readonly string[]) {
    this.#store = store
    this.#bases = bases
    this.sendTo = sendTo
    bases.watch((base, change, before, after) => {
      // What a workflow writes sets off nothing, so two of them cannot keep each other going.
      if (change.via !== 'workflow' && change.undoes === undefined) this.#run(base, change, before, after)
    })
  }
  #run(base: string, change: Change, before: Base, after: Base): void {
    for (const one of due(before, after, change)) {
      const { id, name } = one.workflow
      let problem: string | undefined
      try {
        const now = this.#bases.read(base).base,
          edits = editsOf(now, one)
        const done =
          edits.length === 0
            ? undefined
            : this.#write(base, `workflow ${id}`, name, 'workflow', `Workflow: ${name}`, edits)
        // Writing what is there already is fine.
        if (isRefusal(done) && done.refused !== 'no_change') problem = done.message
        const messages = problem === undefined ? messagesOf(this.#bases.read(base).base, one) : []
        if (messages.length > 0) {
          void this.#send(messages).then((wrong) => this.#log(base, id, one.records.length, wrong))
          continue
        }
      } catch (error) {
        console.error(`Workflow ${id} failed:`, error)
        problem = 'Something went wrong on the server'
      }
      this.#log(base, id, one.records.length, problem)
    }
  }
  #write(base: string, by: string, byName: string, via: 'form' | 'workflow', says: string, edits: readonly RawEdit[]) {
    const changeId = newId('')
    return this.#bases.write({ by, byName, via, session: via }, base, { changeId, says }, ({ base: now }) =>
      request(
        now,
        edits,
        { id: idsFrom(changeId), by, byName, isOwner: false, now: new Date().toISOString() },
        'editor',
      ),
    )
  }
  async #send(messages: readonly Message[]): Promise<string | undefined> {
    for (const { url, body } of messages) {
      const { host } = new URL(url)
      if (!this.sendTo.includes(host))
        return `This server does not send to ${host}. Its owner can allow that with SEND_TO`
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        })
        await response.body?.cancel()
        if (!response.ok) return `${host} answered ${response.status}`
      } catch {
        return `${host} did not answer`
      }
    }
    return undefined
  }
  #log(base: string, workflow: string, records: number, problem: string | undefined): void {
    try {
      this.#store.run(
        'INSERT INTO runs VALUES (?, ?, ?, ?, ?)',
        base,
        new Date().toISOString(),
        workflow,
        records,
        problem ?? null,
      )
      this.#store.run(
        'DELETE FROM runs WHERE base = ? AND rowid NOT IN (SELECT rowid FROM runs WHERE base = ? ORDER BY rowid DESC LIMIT ?)',
        base,
        base,
        keptRuns,
      )
    } catch (error) {
      console.error('A workflow run could not be noted:', error)
    }
  }
  runs(base: string) {
    return this.#store
      .all('SELECT at, workflow, records, problem FROM runs WHERE base = ? ORDER BY rowid DESC', base)
      .map((row) => ({
        at: String(row['at']),
        workflow: String(row['workflow']),
        records: Number(row['records']),
        problem: row['problem'] === null ? null : String(row['problem']),
      }))
  }

  form(base: string, id: string) {
    const held = this.#bases.readOpen(base)
    return held === undefined
      ? refuse('not_there', 'This form is closed, or the link is wrong')
      : openForm(held.base, id)
  }
  /** Anyone with the link can send a form, so each form takes only so many a minute. */
  submit(base: string, id: string, answers: Answers): Refusal | undefined {
    const open = this.form(base, id)
    if (isRefusal(open)) return open
    const edit = submission(open, answers)
    if (isRefusal(edit)) return edit
    if (this.#tooOften(`${base}/${id}`))
      return refuse('too_many', 'Many people are sending this form. Try again in a minute')
    const { name } = open.form
    const done = this.#write(base, `form ${id}`, name, 'form', `Form: ${name}`, [edit])
    return isRefusal(done) ? done : undefined
  }
  #tooOften(form: string): boolean {
    const now = Date.now(),
      before = this.#sent.get(form),
      minute = before === undefined || before.until < now ? { count: 0, until: now + 60_000 } : before
    minute.count++
    if (this.#sent.size > 10_000) this.#sent.clear()
    this.#sent.set(form, minute)
    return minute.count > answersAMinute
  }
}
