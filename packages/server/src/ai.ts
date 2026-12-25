import { AccessError, type People } from '@agent-access/client'
import {
  type AiCell,
  aiDue,
  aiOf,
  type Base,
  type Change,
  canWrite,
  cellText,
  type Field,
  find,
  hasOptions,
  idsFrom,
  inputsOf,
  isByAi,
  isRefusal,
  type Refusal,
  type Row,
  refuse,
  request,
  type Table,
  type Value,
  wallTime,
} from '@agent-tables/engine'
import { type Ai, type Answer, askFor, readAnswer } from './asks.ts'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Crowd } from './crowd.ts'
import type { Actor } from './people.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

/** How long to wait before each new try. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000]
const atOnce = 16,
  atOnceForABase = 4,
  mostWaiting = 20_000
/** So that AI starts when somebody is done typing, and once for several changes in a row. */
const quietFor = 3_000
const tellEvery = 1_000
/** Looks at the clock at least this often, for a new day or a clock that was set. */
const lookEvery = 60_000
export const usualADay = 1_000

/** Marks what AI wrote because of a workflow or a sync. It sets off no workflow, so they cannot keep each other going. */
const afterOthers = 'ai after a workflow'
export const isQuiet = ({ via, session }: Pick<Change, 'via' | 'session'>): boolean =>
  via === 'workflow' || via === 'sync' || (via === 'ai' && session === afterOthers)

interface Asker {
  /** The ID of the person it is for, or "ai" where a form or workflow set it off. */
  readonly by: string
  readonly name: string
  readonly isByHand: boolean
  readonly isQuiet: boolean
}
/** A question that waits. It has a new `turn` each time it is asked again, so that an old answer counts for nothing. */
interface Waiting extends AiCell, Asker {
  readonly base: string
  readonly turn: string
  readonly tries: number
}
interface Place {
  readonly now: Base
  readonly table: Table
  readonly field: Field
  readonly row: Row
}
export interface AiState {
  /** Whether this server has AI at all. */
  readonly isOn: boolean
  readonly usedToday: number
  readonly mostADay: number
  readonly fields: readonly {
    readonly table: string
    readonly field: string
    readonly waiting: readonly string[]
    /** Why some of those that wait have to wait longer. */
    readonly trouble?: string
    readonly problems: readonly { readonly record: string; readonly says: string }[]
  }[]
}
const noAi = () =>
  refuse('invalid', 'This server has no key for an AI service. Whoever runs it can set one with AI_KEY')

/**
 * Has AI write the values of AI fields, one question for each record. What waits is in the database, so a
 * restart loses nothing.
 */
export class AiFields {
  readonly #store: Store
  readonly #bases: Bases
  readonly #crowd: Crowd
  readonly #people: People
  readonly #credits: number
  readonly #clock: Clock
  readonly #ai: Ai | undefined
  readonly #mostADay: number
  readonly #tell: (base: string) => void
  /** The questions that are on their way, with their base. */
  readonly #going = new Map<string, string>()
  readonly #telling = new Set<string>()
  readonly #stop = new AbortController()
  #restUntil = 0
  #callOff = (): void => undefined
  constructor(
    {
      store,
      bases,
      crowd,
      people,
      clock,
      tell,
    }: {
      readonly store: Store
      readonly bases: Bases
      readonly crowd: Crowd
      readonly people: People
      readonly clock: Clock
      /** Lets the pages that show a base know that something else waits now. */
      readonly tell: (base: string) => void
    },
    ai: Ai | undefined,
    mostADay = usualADay,
    /** What one answer costs, where Agent Access counts credits. */
    credits = 0,
  ) {
    this.#store = store
    this.#bases = bases
    this.#crowd = crowd
    this.#people = people
    this.#credits = credits
    this.#clock = clock
    this.#tell = tell
    this.#ai = ai
    this.#mostADay = mostADay
    bases.watch((base, change, before, after) => this.#follow(base, change, before, after))
    if (ai !== undefined) this.#callOff = clock.after(0, () => this.#look())
  }
  close(): void {
    this.#callOff()
    this.#stop.abort()
  }

  /**
   * The one place that decides whether somebody may have AI fill a field: who sees it and may write in it. A field
   * whose prompt reads something hidden is hidden itself, so who sees it also sees all that AI reads.
   */
  #mayRun(actor: Actor, base: string, asked: { readonly table: string; readonly field: string }) {
    const open = this.#bases.open(actor, base, 'editor')
    if (isRefusal(open)) return open
    const table = find('table', open.base.tables, asked.table)
    if (isRefusal(table)) return table
    const field = find('field', table.fields, asked.field)
    if (isRefusal(field)) return field
    if (aiOf(field) === undefined) return refuse('invalid', `${field.name} is not an AI field. Give it a prompt first`)
    return canWrite(open.base, table, field, open.role)
      ? { table, field, limited: open.limited }
      : refuse('not_allowed', `You cannot change ${field.name}. An owner can say who may`)
  }
  /** The same question later, when the turn of a record comes. The person may have lost the base or the field by then. */
  #mayStill({ base, by, table: tableId, field: fieldId, record }: Waiting): boolean {
    const seen = this.#bases.seen(base, by),
      table = seen?.base.tables[tableId],
      field = table?.fields[fieldId]
    return (
      seen !== undefined &&
      table?.records[record] !== undefined &&
      field !== undefined &&
      canWrite(seen.base, table, field, seen.role)
    )
  }

  /** Has AI write a field of these records, also where a person wrote something. */
  run(actor: Actor, base: string, asked: { table: string; field: string; records: readonly string[] }) {
    const found = this.#mayRun(actor, base, asked)
    if (isRefusal(found)) return found
    if (this.#ai === undefined) return noAi()
    const { table, field, limited } = found,
      records = [...new Set(asked.records)],
      missing = records.find((id) => !Object.hasOwn(table.records, id)),
      waiting = Number(
        this.#store.one('SELECT count(*) AS count FROM ai_asks WHERE base = ? AND next IS NOT NULL', base)?.count,
      )
    if (missing !== undefined) return refuse('not_there', `There is no record ${missing} in ${table.name}`)
    if (waiting + records.length > mostWaiting)
      return refuse(
        'too_large',
        `At most ${mostWaiting} records of a base can wait for AI${limited ? '. Ask for fewer, or wait a while' : `, and ${waiting} do`}`,
      )
    const { id, name } = actor.person
    this.#store.together(() => {
      for (const record of records)
        this.#ask(
          base,
          { table: table.id, field: field.id, record },
          { by: id, name, isByHand: true, isQuiet: false },
          this.#clock.now(),
        )
    })
    this.#tellSoon(base)
    this.#look()
    return { asked: records.length, usedToday: this.#usedToday(base), mostADay: this.#mostADay }
  }
  /** Takes back what waits, and forgets what went wrong. Without records, all of the field that the person sees. */
  cancel(
    actor: Actor,
    base: string,
    asked: { table: string; field: string; records?: readonly string[] | undefined },
  ): { readonly canceled: number } | Refusal {
    const found = this.#mayRun(actor, base, asked)
    if (isRefusal(found)) return found
    const { table, field } = found,
      only = asked.records === undefined ? undefined : new Set(asked.records)
    const canceled = this.#store.together(() => {
      let count = 0
      for (const { record } of this.#store.all(
        'SELECT record FROM ai_asks WHERE base = ? AND table_id = ? AND field = ?',
        base,
        table.id,
        field.id,
      ))
        if (table.records[String(record)] !== undefined && only?.has(String(record)) !== false)
          count += this.#forget(base, { table: table.id, field: field.id, record: String(record) })
      return count
    })
    this.#tellSoon(base)
    return { canceled }
  }
  /** What waits and what went wrong, in the fields and records that this person sees. */
  state(actor: Actor, base: string): AiState | Refusal {
    const open = this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    const { tables } = open.base,
      fields = new Map<
        string,
        { -readonly [Part in keyof AiState['fields'][number]]: AiState['fields'][number][Part] }
      >()
    for (const row of this.#store.all(
      'SELECT table_id, field, record, next, problem FROM ai_asks WHERE base = ? ORDER BY next, rowid',
      base,
    )) {
      const [table, field, record] = [String(row.table_id), String(row.field), String(row.record)]
      if (tables[table]?.records[record] === undefined || aiOf(tables[table].fields[field]) === undefined) continue
      const one = fields.get(`${table}/${field}`) ?? { table, field, waiting: [], problems: [] }
      fields.set(`${table}/${field}`, one)
      if (row.next === null) one.problems = [...one.problems, { record, says: String(row.problem) }]
      else {
        one.waiting = [...one.waiting, record]
        if (row.problem !== null) one.trouble = String(row.problem)
      }
    }
    return {
      isOn: this.#ai !== undefined,
      usedToday: this.#usedToday(base),
      mostADay: this.#mostADay,
      fields: [...fields.values()],
    }
  }

  #ask(base: string, { table, field, record }: AiCell, { by, name, isByHand, isQuiet }: Asker, next: number): void {
    this.#store.run(
      `INSERT INTO ai_asks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
       ON CONFLICT DO UPDATE SET turn = excluded.turn, by = excluded.by, name = excluded.name, by_hand = excluded.by_hand,
         quiet = CASE WHEN next IS NULL THEN excluded.quiet ELSE min(quiet, excluded.quiet) END,
         tries = 0, next = excluded.next, problem = NULL`,
      base,
      table,
      field,
      record,
      newId(''),
      by,
      name,
      isByHand ? 1 : 0,
      isQuiet ? 1 : 0,
      next,
    )
  }
  #done(base: string, turn: string): undefined {
    this.#store.run('DELETE FROM ai_asks WHERE base = ? AND turn = ?', base, turn)
    return undefined
  }
  #forget(base: string, { table, field, record }: AiCell): number {
    return this.#store.run(
      'DELETE FROM ai_asks WHERE base = ? AND table_id = ? AND field = ? AND record = ?',
      base,
      table,
      field,
      record,
    )
  }
  /** After each change: what is settled by it no longer waits, and what AI should write anew does. */
  #follow(base: string, change: Change, before: Base, after: Base): void {
    if (this.#store.one('SELECT 1 FROM ai_asks WHERE base = ? LIMIT 1', base) !== undefined) {
      const forgotten = this.#store.together(() => this.#settledBy(base, change))
      if (forgotten > 0) this.#tellSoon(base)
    }
    if (this.#ai === undefined) return
    const due = aiDue(before, after, change.puts)
    if (due.length === 0) return
    const person = after.people?.[change.by],
      next = this.#clock.now() + quietFor
    const asker: Asker = {
      by: person === undefined ? 'ai' : change.by,
      name: person?.name ?? change.byName.replace(/^AI for /, ''),
      isByHand: false,
      isQuiet: isQuiet(change),
    }
    this.#store.together(() => {
      for (const cell of due) this.#ask(base, cell, asker, next)
    })
    this.#tellSoon(base)
    this.#wait()
  }
  /** Somebody wrote the value by hand, or took away the record, the field or the table. */
  #settledBy(base: string, { puts, via }: Change): number {
    let count = 0
    for (const { at, after } of puts) {
      const [top, table = '', part, id = '', inside, field = ''] = at.split('/')
      if (top !== 'tables') continue
      if (part === undefined && after === null)
        count += this.#store.run('DELETE FROM ai_asks WHERE base = ? AND table_id = ?', base, table)
      // A field that was set up anew may have no problem any more.
      if (part === 'fields' && inside === undefined)
        count += this.#store.run(
          'DELETE FROM ai_asks WHERE base = ? AND table_id = ? AND field = ? AND (next IS NULL OR ?)',
          base,
          table,
          id,
          after === null ? 1 : 0,
        )
      if (part === 'records' && inside === undefined && after === null)
        count += this.#store.run('DELETE FROM ai_asks WHERE base = ? AND table_id = ? AND record = ?', base, table, id)
      if (part === 'records' && inside === 'values' && via !== 'ai')
        count += this.#forget(base, { table, field, record: id })
    }
    return count
  }

  #tellSoon(base: string): void {
    if (this.#telling.has(base)) return
    this.#telling.add(base)
    this.#clock.after(tellEvery, () => {
      this.#telling.delete(base)
      if (!this.#stop.signal.aborted) this.#tell(base)
    })
  }
  #look(): void {
    if (this.#stop.signal.aborted) return
    try {
      if (this.#clock.now() >= this.#restUntil) this.#start()
    } catch (error) {
      console.error('AI fields could not be looked after:', error)
    }
    this.#wait()
  }
  #wait(): void {
    this.#callOff()
    if (this.#stop.signal.aborted) return
    const now = this.#clock.now(),
      row = this.#store.one('SELECT min(next) AS next FROM ai_asks WHERE next > ?', now),
      next = this.#restUntil > now ? this.#restUntil : typeof row?.next === 'number' ? row.next : Infinity
    this.#callOff = this.#clock.after(Math.min(next - now, lookEvery), () => this.#look())
  }
  /** Days go by the time zone of the base. */
  #today(base: string): string {
    return new Date(wallTime(this.#bases.whole(base).base.zone, this.#clock.now())).toISOString().slice(0, 10)
  }
  #usedToday(base: string): number {
    const row = this.#store.one('SELECT asked FROM ai_days WHERE base = ? AND day = ?', base, this.#today(base))
    return Number(row?.asked ?? 0)
  }
  #count(base: string): void {
    const today = this.#today(base)
    this.#store.run('DELETE FROM ai_days WHERE base = ? AND day <> ?', base, today)
    this.#store.run('INSERT INTO ai_days VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET asked = asked + 1', base, today)
  }
  /** Asks what is due, a few at a time, and of each base only as much as it may ask today. The rest keeps waiting. */
  #start(): void {
    const now = this.#clock.now()
    const bases = this.#store.all(
      'SELECT a.base FROM ai_asks a JOIN bases b ON b.id = a.base WHERE a.next <= ? AND b.deleted IS NULL GROUP BY a.base ORDER BY random()',
      now,
    )
    for (const one of bases) {
      const base = String(one.base)
      for (;;) {
        const going = [...this.#going.values()].filter((other) => other === base).length
        if (going >= atOnceForABase || this.#going.size >= atOnce || this.#usedToday(base) >= this.#mostADay) break
        const next = this.#store
          .all('SELECT * FROM ai_asks WHERE base = ? AND next <= ? ORDER BY next, rowid LIMIT ?', base, now, going + 1)
          .map(waitingIn)
          .find(({ turn }) => !this.#going.has(turn))
        if (next === undefined) break
        this.#take(next)
      }
    }
  }
  /** Where the question is about, or nothing if it is no longer wanted. */
  #placeOf(waiting: Waiting): Place | undefined {
    const { base, table: tableId, field: fieldId, record, isByHand } = waiting,
      now = this.#bases.wholeOpen(base)?.base,
      table = now?.tables[tableId],
      field = table?.fields[fieldId],
      row = table?.records[record]
    if (now === undefined || table === undefined || field === undefined || row === undefined) return undefined
    if (isByHand && !this.#mayStill(waiting)) return undefined
    const isFree = row.values[field.id] === undefined || isByAi(row, field.id)
    return aiOf(field) === undefined || !(isByHand || isFree) ? undefined : { now, table, field, row }
  }
  #take(waiting: Waiting): void {
    const { base, isByHand } = waiting,
      place = this.#placeOf(waiting),
      ai = aiOf(place?.field)
    if (place === undefined || ai === undefined) {
      this.#done(base, waiting.turn)
      this.#tellSoon(base)
      return
    }
    const { now, table, field, row } = place,
      inputs = inputsOf(ai).map((id) => table.fields[id])
    const hasText = inputs.some((input) => input !== undefined && cellText(now, table, row, input) !== '')
    const problem = inputs.includes(undefined)
      ? 'The prompt reads a field that was deleted. Change the prompt'
      : hasOptions(field) && field.options.length === 0
        ? `${field.name} has no options yet`
        : isByHand && !hasText
          ? 'The fields that the prompt reads are blank here'
          : undefined
    if (problem !== undefined) this.#fail(waiting, problem)
    // What AI made of the text before goes with it.
    else if (!hasText) this.#settle(waiting, null)
    else {
      this.#count(base)
      void this.#answer(waiting, askFor(now, table, row, field, ai, this.#today(base)))
    }
  }
  async #answer(waiting: Waiting, ask: ReturnType<typeof askFor>): Promise<void> {
    const { turn, base } = waiting
    this.#going.set(turn, base)
    let answer: Answer
    try {
      const held = await this.#hold(waiting)
      answer = (await this.#ai?.({ ...ask, signal: this.#stop.signal })) ?? { problem: 'This server has no AI' }
      await held('json' in answer)
      // Whether its person may still write here is asked before the answer is written.
      await this.#crowd.load(base)
    } catch (error) {
      if (error instanceof AccessError)
        answer = { problem: error.message, tryAgain: error.code === 'upstream' || error.code === 'conflict' }
      else {
        console.error('A question to AI failed:', error)
        answer = { problem: 'Something went wrong on the server' }
      }
    }
    // It is still in the database, and is asked again after a restart.
    if (this.#stop.signal.aborted) return
    this.#going.delete(turn)
    if ('json' in answer) {
      const now = this.#bases.wholeOpen(base)?.base,
        field = now?.tables[waiting.table]?.fields[waiting.field],
        value = now === undefined || field === undefined ? null : readAnswer(now, field, answer.json)
      if (isRefusal(value)) this.#fail(waiting, value.message)
      else this.#settle(waiting, value)
    } else {
      if (answer.rest !== undefined) this.#restUntil = this.#clock.now() + answer.rest
      const wait = answer.tryAgain === true ? waits[waiting.tries] : undefined
      this.#fail(waiting, answer.problem, wait === undefined ? undefined : Math.max(wait, answer.rest ?? 0))
    }
    this.#look()
  }
  /** Holds the credits for one answer. What it gives takes them, or gives them back if there was no answer. */
  async #hold({ base, turn, by }: Waiting): Promise<(isAnswered: boolean) => Promise<void>> {
    const { credits } = this.#people,
      organization = this.#bases.organization(base)
    if (credits === null || this.#credits === 0 || organization === null) return async () => undefined
    try {
      const { id } = await credits.reserve({
        organization,
        person: by === 'ai' ? null : by,
        reference: turn,
        what: 'AI field',
        credits: this.#credits,
        minutes: 10,
      })
      return async (isAnswered) => {
        // The answer is there. If this is not heard, the credits are free again by themselves.
        await credits.settle({ id, credits: isAnswered ? this.#credits : 0 }).catch((error: unknown) => {
          console.error('Credits for an AI field could not be settled:', error)
        })
      }
    } catch (error) {
      // It was paid before the server stopped, and the answer was lost.
      if (error instanceof AccessError && error.code === 'already_paid') return async () => undefined
      throw error
    }
  }
  /** Notes what went wrong, and tries again after a while if that may help. */
  #fail({ base, turn, tries }: Waiting, problem: string, wait?: number): void {
    this.#store.run(
      'UPDATE ai_asks SET problem = ?, tries = ?, next = ? WHERE base = ? AND turn = ?',
      problem,
      tries + 1,
      wait === undefined ? null : this.#clock.now() + wait,
      base,
      turn,
    )
    this.#tellSoon(base)
  }
  /** Writes the value, through the same edit as everybody, unless the question was taken back or asked anew. */
  #settle(waiting: Waiting, value: Value | null): void {
    const { base, table, field, record, turn, by, name, isQuiet } = waiting
    try {
      const problem = this.#store.together(() => {
        // From here on it does not wait, so what the change sets off is a new question.
        if (this.#store.run('UPDATE ai_asks SET next = NULL WHERE base = ? AND turn = ?', base, turn) === 0)
          return undefined
        const place = this.#placeOf(waiting)
        if (place === undefined) return this.#done(base, turn)
        const author = {
          by,
          byName: `AI for ${name}`,
          via: 'ai',
          session: isQuiet ? afterOthers : 'ai',
        } as const
        const says = `AI: ${place.field.name}`,
          edits = [{ edit: 'setValues', table, records: [{ id: record, values: { [field]: value } }] }],
          context = {
            id: idsFrom(turn),
            by,
            byName: author.byName,
            isOwner: false,
            now: new Date(this.#clock.now()).toISOString(),
            isAi: true,
          }
        const done = this.#bases.write(author, base, { changeId: turn, says }, (held) =>
          request(held.base, edits, context, 'editor'),
        )
        return isRefusal(done) && done.refused !== 'no_change' ? done.message : this.#done(base, turn)
      })
      if (problem !== undefined) this.#fail(waiting, problem)
    } catch (error) {
      console.error('An answer of AI could not be saved:', error)
      this.#fail(waiting, 'Something went wrong on the server')
    }
    this.#tellSoon(base)
  }
}
const waitingIn = (row: Readonly<Record<string, unknown>>): Waiting => ({
  base: String(row.base),
  table: String(row.table_id),
  field: String(row.field),
  record: String(row.record),
  turn: String(row.turn),
  by: String(row.by),
  name: String(row.name),
  isByHand: row.by_hand === 1,
  isQuiet: row.quiet === 1,
  tries: Number(row.tries),
})
