import { AccessError, type People } from '@agent-access/client'
import type { Sql } from '@agent-kit/database'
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
import { Alarm } from './alarm.ts'
import { type Ai, type Answer, askFor, readAnswer } from './asks.ts'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import { hold } from './credits.ts'
import type { Crowd } from './crowd.ts'
import type { Going } from './going.ts'
import type { Actor } from './people.ts'
import { newId } from './rules/tokens.ts'
import type { Database } from './store.ts'

/** How long to wait before each new try. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000]
const atOnce = 16,
  atOnceForABase = 4,
  mostWaiting = 20_000
/** So that AI starts when somebody is done typing, and once for several changes in a row. */
const quietFor = 3_000
const tellEvery = 1_000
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
  readonly #db: Database
  readonly #bases: Bases
  readonly #crowd: Crowd
  readonly #people: People
  readonly #credits: number
  readonly #clock: Clock
  readonly #ai: Ai | undefined
  readonly #mostADay: number
  readonly #tell: (base: string) => Promise<void>
  readonly #going: Going
  readonly #alarm: Alarm
  /** The questions that are on their way, with their base. */
  readonly #asking = new Map<string, string>()
  readonly #telling = new Set<string>()
  readonly #stop = new AbortController()
  #restUntil = 0
  constructor(
    {
      db,
      bases,
      crowd,
      people,
      clock,
      going,
      tell,
    }: {
      readonly db: Database
      readonly bases: Bases
      readonly crowd: Crowd
      readonly people: People
      readonly clock: Clock
      readonly going: Going
      /** Lets the pages that show a base know that something else waits now. */
      readonly tell: (base: string) => Promise<void>
    },
    ai: Ai | undefined,
    mostADay = usualADay,
    /** What one answer costs, where Agent Access counts credits. */
    credits = 0,
  ) {
    this.#db = db
    this.#bases = bases
    this.#crowd = crowd
    this.#people = people
    this.#credits = credits
    this.#clock = clock
    this.#going = going
    this.#tell = tell
    this.#ai = ai
    this.#mostADay = mostADay
    this.#alarm = new Alarm(
      { clock, going },
      () => this.#look(),
      () => this.#next(),
    )
    bases.watch((sql, base, change, before, after) => this.#follow(sql, base, change, before, after))
    if (ai !== undefined) this.#alarm.soon()
  }
  close(): void {
    this.#alarm.close()
    this.#stop.abort()
  }

  /**
   * The one place that decides whether somebody may have AI fill a field: who sees it and may write in it. A field
   * whose prompt reads something hidden is hidden itself, so who sees it also sees all that AI reads.
   */
  async #mayRun(sql: Sql, actor: Actor, base: string, asked: { readonly table: string; readonly field: string }) {
    const open = await this.#bases.open(actor, base, 'editor', sql)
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
  async #mayStill({ base, by, table: tableId, field: fieldId, record }: Waiting, sql?: Sql): Promise<boolean> {
    const seen = (await this.#bases.seen(base, [by], sql)).get(by),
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
  async run(actor: Actor, base: string, asked: { table: string; field: string; records: readonly string[] }) {
    const no = await this.#bases.alone(base, async ({ sql }) => {
      const found = await this.#mayRun(sql, actor, base, asked)
      if (isRefusal(found)) return found
      if (this.#ai === undefined) return noAi()
      const { table, field, limited } = found,
        missing = asked.records.find((id) => !Object.hasOwn(table.records, id)),
        cells = [...new Set(asked.records)].map((record) => ({ table: table.id, field: field.id, record }))
      if (missing !== undefined) return refuse('not_there', `There is no record ${missing} in ${table.name}`)
      const row = await sql.one('SELECT count(*) AS count FROM ai_asks WHERE base = $1 AND next IS NOT NULL', [base]),
        waiting = Number(row?.count)
      if (waiting + cells.length > mostWaiting)
        return refuse(
          'too_large',
          `At most ${mostWaiting} records of a base can wait for AI${limited ? '. Ask for fewer, or wait a while' : `, and ${waiting} do`}`,
        )
      const { id, name } = actor.person
      await this.#ask(sql, base, cells, { by: id, name, isByHand: true, isQuiet: false }, this.#clock.now())
      return undefined
    })
    if (no !== undefined) return no
    this.#tellSoon(base)
    void this.#alarm.look()
    return {
      asked: new Set(asked.records).size,
      usedToday: await this.#usedToday(base),
      mostADay: this.#mostADay,
    }
  }
  /** Takes back what waits, and forgets what went wrong. Without records, all of the field that the person sees. */
  async cancel(
    actor: Actor,
    base: string,
    asked: { table: string; field: string; records?: readonly string[] | undefined },
  ): Promise<{ readonly canceled: number } | Refusal> {
    const canceled = await this.#bases.alone(base, async ({ sql }) => {
      const found = await this.#mayRun(sql, actor, base, asked)
      if (isRefusal(found)) return found
      const { table, field } = found,
        records = (asked.records ?? Object.keys(table.records)).filter((id) => Object.hasOwn(table.records, id))
      return sql.run('DELETE FROM ai_asks WHERE base = $1 AND table_id = $2 AND field = $3 AND record = ANY($4)', [
        ...[base, table.id, field.id, records],
      ])
    })
    if (isRefusal(canceled)) return canceled
    this.#tellSoon(base)
    return { canceled }
  }
  /** What waits and what went wrong, in the fields and records that this person sees. */
  async state(actor: Actor, base: string): Promise<AiState | Refusal> {
    const open = await this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    const { tables } = open.base,
      fields = new Map<
        string,
        { -readonly [Part in keyof AiState['fields'][number]]: AiState['fields'][number][Part] }
      >()
    for (const row of await this.#db.all(
      'SELECT table_id, field, record, next, problem FROM ai_asks WHERE base = $1 ORDER BY next NULLS FIRST, nr',
      [base],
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
      usedToday: await this.#usedToday(base),
      mostADay: this.#mostADay,
      fields: [...fields.values()],
    }
  }

  /** Asks for these cells, anew where they wait already. In a turn with the base. */
  async #ask(
    sql: Sql,
    base: string,
    cells: readonly AiCell[],
    { by, name, isByHand, isQuiet }: Asker,
    next: number,
  ): Promise<void> {
    await sql.run(
      `INSERT INTO ai_asks SELECT $1, table_id, field, record, turn, $6, $7, $8, $9, 0, $10, NULL
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) WITH ORDINALITY
         AS t (table_id, field, record, turn, at) ORDER BY at
       ON CONFLICT (base, table_id, field, record) DO UPDATE SET turn = excluded.turn, by = excluded.by,
         name = excluded.name, by_hand = excluded.by_hand,
         quiet = excluded.quiet AND (ai_asks.next IS NULL OR ai_asks.quiet),
         tries = 0, next = excluded.next, problem = NULL`,
      [
        ...[base, cells.map(({ table }) => table), cells.map(({ field }) => field), cells.map(({ record }) => record)],
        ...[cells.map(() => newId('')), by, name, isByHand, isQuiet, next],
      ],
    )
  }
  async #done(sql: Sql, { base, turn }: Waiting): Promise<undefined> {
    await sql.run('DELETE FROM ai_asks WHERE base = $1 AND turn = $2', [base, turn])
    return undefined
  }
  /** With each change: what is settled by it no longer waits, and what AI should write anew does. */
  async #follow(sql: Sql, base: string, change: Change, before: Base, after: Base) {
    const forgotten = await settledBy(sql, base, change),
      due = this.#ai === undefined ? [] : aiDue(before, after, change.puts)
    if (due.length > 0) {
      const person = after.people?.[change.by]
      const asker: Asker = {
        by: person === undefined ? 'ai' : change.by,
        name: person?.name ?? change.byName.replace(/^AI for /, ''),
        isByHand: false,
        isQuiet: isQuiet(change),
      }
      await this.#ask(sql, base, due, asker, this.#clock.now() + quietFor)
    }
    if (forgotten === 0 && due.length === 0) return undefined
    return async () => {
      this.#tellSoon(base)
      if (due.length > 0) await this.#alarm.wait()
    }
  }

  #tellSoon(base: string): void {
    if (this.#telling.has(base)) return
    this.#telling.add(base)
    this.#clock.after(tellEvery, async () => {
      this.#telling.delete(base)
      if (!this.#stop.signal.aborted) await this.#going.watch(this.#tell(base))
    })
  }
  async #look(): Promise<void> {
    try {
      if (this.#clock.now() >= this.#restUntil) await this.#start()
    } catch (error) {
      console.error('AI fields could not be looked after:', error)
    }
  }
  async #next(): Promise<number | undefined> {
    const now = this.#clock.now()
    if (this.#restUntil > now) return this.#restUntil
    const row = await this.#db.one('SELECT min(next) AS next FROM ai_asks WHERE next > $1', [now])
    return typeof row?.next === 'number' ? row.next : undefined
  }
  /** Days go by the time zone of the base. */
  async #today(base: string): Promise<string> {
    const { zone } = (await this.#bases.whole(base)).base
    return new Date(wallTime(zone, this.#clock.now())).toISOString().slice(0, 10)
  }
  async #usedToday(base: string): Promise<number> {
    const row = await this.#db.one('SELECT asked FROM ai_days WHERE base = $1 AND day = $2', [
      ...[base, await this.#today(base)],
    ])
    return Number(row?.asked ?? 0)
  }
  async #count(base: string, today: string): Promise<void> {
    await this.#db.run('DELETE FROM ai_days WHERE base = $1 AND day <> $2', [base, today])
    await this.#db.run(
      'INSERT INTO ai_days VALUES ($1, $2, 1) ON CONFLICT (base, day) DO UPDATE SET asked = ai_days.asked + 1',
      [base, today],
    )
  }
  /** Asks what is due, a few at a time, and of each base only as much as it may ask today. The rest keeps waiting. */
  async #start(): Promise<void> {
    const now = this.#clock.now()
    const bases = await this.#db.all(
      `SELECT a.base FROM ai_asks a JOIN bases b ON b.id = a.base WHERE a.next <= $1 AND b.deleted IS NULL
       GROUP BY a.base ORDER BY random()`,
      [now],
    )
    for (const one of bases) {
      const base = String(one.base)
      for (;;) {
        // One that is answered while we read is still among what we read.
        const before = new Set(this.#asking.keys()),
          asking = [...this.#asking.values()].filter((other) => other === base).length
        if (asking >= atOnceForABase || this.#asking.size >= atOnce) break
        if ((await this.#usedToday(base)) >= this.#mostADay) break
        // The answer to the one before may have asked for a rest.
        if (this.#clock.now() < this.#restUntil) return
        const rows = await this.#db.all(
          'SELECT * FROM ai_asks WHERE base = $1 AND next <= $2 ORDER BY next, nr LIMIT $3',
          [base, now, asking + 1],
        )
        const next = rows.map(waitingIn).find(({ turn }) => !before.has(turn))
        if (next === undefined || this.#stop.signal.aborted) break
        await this.#take(next)
      }
    }
  }
  /** Where the question is about, or nothing if it is no longer wanted. */
  async #placeOf(waiting: Waiting, sql?: Sql): Promise<Place | undefined> {
    const { base, table: tableId, field: fieldId, record, isByHand } = waiting,
      now = (await this.#bases.wholeOpen(base, sql))?.base,
      table = now?.tables[tableId],
      field = table?.fields[fieldId],
      row = table?.records[record]
    if (now === undefined || table === undefined || field === undefined || row === undefined) return undefined
    if (isByHand && !(await this.#mayStill(waiting, sql))) return undefined
    const isFree = row.values[field.id] === undefined || isByAi(row, field.id)
    return aiOf(field) === undefined || !(isByHand || isFree) ? undefined : { now, table, field, row }
  }
  async #take(waiting: Waiting): Promise<void> {
    const { base, isByHand } = waiting,
      place = await this.#placeOf(waiting),
      ai = aiOf(place?.field)
    if (place === undefined || ai === undefined) {
      await this.#done(this.#db, waiting)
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
    if (problem !== undefined) return this.#fail(waiting, problem)
    // What AI made of the text before goes with it.
    if (!hasText) return this.#settle(waiting, null)
    const today = await this.#today(base)
    await this.#count(base, today)
    this.#asking.set(waiting.turn, base)
    const over = this.#answer(waiting, askFor(now, table, row, field, ai, today)).finally(() => {
      this.#asking.delete(waiting.turn)
      void this.#alarm.look()
    })
    this.#going.start('A question to AI', over)
  }
  async #answer(waiting: Waiting, ask: ReturnType<typeof askFor>): Promise<void> {
    const { turn, base } = waiting,
      { signal } = this.#stop
    let answer: Answer
    try {
      const settle = await hold(this.#people.credits, {
        ...{ organization: await this.#bases.organization(base), credits: this.#credits },
        ...{ person: waiting.by === 'ai' ? null : waiting.by, reference: turn, what: 'AI field' },
      })
      answer = (await untilStopped(this.#ai?.({ ...ask, signal }), signal)) ?? { problem: 'This server has no AI' }
      await settle('json' in answer)
      // Whether its person may still write here is asked before the answer is written.
      await this.#crowd.load(base)
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof AccessError)
        answer = { problem: error.message, tryAgain: error.code === 'upstream' || error.code === 'conflict' }
      else {
        console.error('A question to AI failed:', error)
        answer = { problem: 'Something went wrong on the server' }
      }
    }
    // It is still in the database, and is asked again after a restart.
    if (signal.aborted) return
    if ('json' in answer) {
      const now = (await this.#bases.wholeOpen(base))?.base,
        field = now?.tables[waiting.table]?.fields[waiting.field],
        value = now === undefined || field === undefined ? null : readAnswer(now, field, answer.json)
      if (isRefusal(value)) await this.#fail(waiting, value.message)
      else await this.#settle(waiting, value)
    } else {
      if (answer.rest !== undefined) this.#restUntil = this.#clock.now() + answer.rest
      const wait = answer.tryAgain === true ? waits[waiting.tries] : undefined
      await this.#fail(waiting, answer.problem, wait === undefined ? undefined : Math.max(wait, answer.rest ?? 0))
    }
  }
  /** Notes what went wrong, and tries again after a while if that may help. */
  async #fail({ base, turn, tries }: Waiting, problem: string, wait?: number): Promise<void> {
    await this.#db.run('UPDATE ai_asks SET problem = $1, tries = $2, next = $3 WHERE base = $4 AND turn = $5', [
      ...[problem, tries + 1, wait === undefined ? null : this.#clock.now() + wait, base, turn],
    ])
    this.#tellSoon(base)
  }
  /** Writes the value, through the same edit as everybody, unless the question was taken back or asked anew. */
  async #settle(waiting: Waiting, value: Value | null): Promise<void> {
    const { base, table, field, record, turn, by, name, isQuiet } = waiting
    try {
      const problem = await this.#bases.alone(base, async ({ sql, write }) => {
        // From here on it does not wait, so what the change sets off is a new question.
        if ((await sql.run('UPDATE ai_asks SET next = NULL WHERE base = $1 AND turn = $2', [base, turn])) === 0)
          return undefined
        const place = await this.#placeOf(waiting, sql)
        if (place === undefined) return this.#done(sql, waiting)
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
        const done = await write(author, { changeId: turn, says }, (held) =>
          request(held.base, edits, context, 'editor'),
        )
        return isRefusal(done) && done.refused !== 'no_change' ? done.message : this.#done(sql, waiting)
      })
      if (problem !== undefined) await this.#fail(waiting, problem)
    } catch (error) {
      console.error('An answer of AI could not be saved:', error)
      await this.#fail(waiting, 'Something went wrong on the server')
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
  isByHand: row.by_hand === true,
  isQuiet: row.quiet === true,
  tries: Number(row.tries),
})
/** What it gives, unless the server stops first. */
async function untilStopped<T>(work: Promise<T> | undefined, signal: AbortSignal): Promise<T | undefined> {
  const { promise, reject } = Promise.withResolvers<never>(),
    stop = () => reject(new Error('The server stopped'))
  signal.addEventListener('abort', stop)
  try {
    return await Promise.race([work, promise])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
/** Somebody wrote the value by hand, or took away the record, the field or the table. Gives how many no longer wait. */
async function settledBy(sql: Sql, base: string, { puts, via }: Change): Promise<number> {
  if ((await sql.one('SELECT 1 FROM ai_asks WHERE base = $1 LIMIT 1', [base])) === undefined) return 0
  const gone: Record<keyof typeof settles, object[]> = { table: [], field: [], record: [], cell: [] }
  for (const { at, after } of puts) {
    const [top, place = '', part, id = '', inside, field = ''] = at.split('/')
    if (top !== 'tables') continue
    if (part === undefined && after === null) gone.table.push({ place })
    if (part === 'fields' && inside === undefined) gone.field.push({ place, field: id, failed: after !== null })
    if (part === 'records' && inside === undefined && after === null) gone.record.push({ place, record: id })
    if (part === 'records' && inside === 'values' && via !== 'ai') gone.cell.push({ place, field, record: id })
  }
  let count = 0
  for (const [what, places] of Object.entries(gone))
    if (places.length > 0)
      count += await sql.run(
        `DELETE FROM ai_asks a USING json_to_recordset($2) AS p (place text, field text, record text, failed boolean)
         WHERE a.base = $1 AND a.table_id = p.place AND ${settles[what as keyof typeof settles]}`,
        [base, JSON.stringify(places)],
      )
  return count
}
/** Which questions no longer wait when one of these is gone or written. */
const settles = {
  table: 'true',
  // A field that was set up anew may have no problem any more.
  field: 'a.field = p.field AND (a.next IS NULL OR NOT p.failed)',
  record: 'a.record = p.record',
  cell: 'a.field = p.field AND a.record = p.record',
}
