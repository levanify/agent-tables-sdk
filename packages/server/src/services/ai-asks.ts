import { Database, type DatabaseError } from '@agent-kit/database/effect'
import type { AiCell, Change } from '@agent-tables/engine'
import { Context, Effect, Layer } from 'effect'
import { newId } from '../rules/tokens.ts'

export interface Asker {
  /** The ID of the person it is for, or "ai" where a form or workflow set it off. */
  readonly by: string
  readonly name: string
  readonly isByHand: boolean
  readonly isQuiet: boolean
}
/** A question that waits. It has a new `turn` each time it is asked again, so that an old answer counts for nothing. */
export interface Waiting extends AiCell, Asker {
  readonly base: string
  readonly turn: string
  readonly tries: number
}
/** A question as pages show it: one that waits, or one that went wrong and does not wait. */
export interface Noted extends AiCell {
  readonly isWaiting: boolean
  readonly problem: string | null
}
interface Stored {
  readonly base: string
  readonly table_id: string
  readonly field: string
  readonly record: string
  readonly turn: string
  readonly by: string
  readonly name: string
  readonly by_hand: boolean
  readonly quiet: boolean
  readonly tries: number
}
const waitingIn = ({ table_id, by_hand, quiet, ...row }: Stored): Waiting => ({
  ...{ base: row.base, table: table_id, field: row.field, record: row.record, turn: row.turn, by: row.by },
  ...{ name: row.name, isByHand: by_hand, isQuiet: quiet, tries: Number(row.tries) },
})
/** Which questions no longer wait when one of these is gone or written. */
const settles = {
  table: 'true',
  // A field that was set up anew may have no problem any more.
  field: 'a.field = p.field AND (a.next IS NULL OR NOT p.failed)',
  record: 'a.record = p.record',
  cell: 'a.field = p.field AND a.record = p.record',
}
type Work<A> = Effect.Effect<A, DatabaseError>

/** The questions to AI that wait, so that a restart loses nothing, and how many each base has asked today. */
export class AiAsks extends Context.Service<
  AiAsks,
  {
    /** Asks for these cells, anew where they wait already. In a turn with the base. */
    readonly ask: (base: string, cells: readonly AiCell[], asker: Asker, next: number) => Work<void>
    readonly waiting: (base: string) => Work<number>
    /** All of a base, those that went wrong first. */
    readonly of: (base: string) => Work<readonly Noted[]>
    /** Takes back what waits for these records, and forgets what went wrong. Gives how many. */
    readonly cancel: (base: string, table: string, field: string, records: readonly string[]) => Work<number>
    /** Somebody wrote the value by hand, or took away the record, the field or the table. Gives how many no longer wait. */
    readonly settledBy: (base: string, change: Change) => Work<number>
    /** The bases where something is due, in any order. */
    readonly basesDue: (now: number) => Work<readonly string[]>
    readonly due: (base: string, now: number, most: number) => Work<readonly Waiting[]>
    /** When something is due that is not due yet. */
    readonly next: (now: number) => Work<number | undefined>
    /** From here on it does not wait. Says whether it still did. */
    readonly begin: (waiting: Waiting) => Work<boolean>
    readonly forget: (waiting: Waiting) => Work<void>
    /** Notes what went wrong, and when it is asked again, if it is. */
    readonly fail: (waiting: Waiting, problem: string, next: number | null) => Work<void>
    readonly usedOn: (base: string, day: string) => Work<number>
    readonly count: (base: string, day: string) => Work<void>
  }
>()('tables/AiAsks') {
  static readonly layer = Layer.effect(
    AiAsks,
    Effect.gen(function* () {
      const db = yield* Database
      return AiAsks.of({
        ask: (base, cells, { by, name, isByHand, isQuiet }, next) =>
          Effect.asVoid(
            db.run(
              `INSERT INTO ai_asks SELECT $1, table_id, field, record, turn, $6, $7, $8, $9, 0, $10, NULL
               FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) WITH ORDINALITY
                 AS t (table_id, field, record, turn, at) ORDER BY at
               ON CONFLICT (base, table_id, field, record) DO UPDATE SET turn = excluded.turn, by = excluded.by,
                 name = excluded.name, by_hand = excluded.by_hand,
                 quiet = excluded.quiet AND (ai_asks.next IS NULL OR ai_asks.quiet),
                 tries = 0, next = excluded.next, problem = NULL`,
              [
                ...[base, cells.map(({ table }) => table), cells.map(({ field }) => field)],
                ...[cells.map(({ record }) => record), cells.map(() => newId('')), by, name, isByHand, isQuiet, next],
              ],
            ),
          ),
        waiting: (base) =>
          Effect.map(
            db.one('SELECT count(*) AS count FROM ai_asks WHERE base = $1 AND next IS NOT NULL', [base]),
            (row) => Number(row?.count),
          ),
        of: (base) =>
          Effect.map(
            db.all<{ table_id: string; field: string; record: string; next: number | null; problem: string | null }>(
              'SELECT table_id, field, record, next, problem FROM ai_asks WHERE base = $1 ORDER BY next NULLS FIRST, nr',
              [base],
            ),
            (rows) =>
              rows.map(({ table_id: table, field, record, next, problem }) => ({
                ...{ table, field, record, isWaiting: next !== null, problem },
              })),
          ),
        cancel: (base, table, field, records) =>
          db.run('DELETE FROM ai_asks WHERE base = $1 AND table_id = $2 AND field = $3 AND record = ANY($4)', [
            ...[base, table, field, [...records]],
          ]),
        settledBy: Effect.fnUntraced(function* (base, { puts, via }) {
          if ((yield* db.one('SELECT 1 FROM ai_asks WHERE base = $1 LIMIT 1', [base])) === undefined) return 0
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
              count += yield* db.run(
                `DELETE FROM ai_asks a USING json_to_recordset($2) AS p (place text, field text, record text, failed boolean)
                 WHERE a.base = $1 AND a.table_id = p.place AND ${settles[what as keyof typeof settles]}`,
                [base, JSON.stringify(places)],
              )
          return count
        }),
        basesDue: (now) =>
          Effect.map(
            db.all<{ base: string }>(
              `SELECT a.base FROM ai_asks a JOIN bases b ON b.id = a.base WHERE a.next <= $1 AND b.deleted IS NULL
               GROUP BY a.base ORDER BY random()`,
              [now],
            ),
            (rows) => rows.map(({ base }) => base),
          ),
        due: (base, now, most) =>
          Effect.map(
            db.all<Stored>('SELECT * FROM ai_asks WHERE base = $1 AND next <= $2 ORDER BY next, nr LIMIT $3', [
              ...[base, now, most],
            ]),
            (rows) => rows.map((row) => waitingIn(row)),
          ),
        next: (now) =>
          Effect.map(
            db.one<{ next: number | null }>('SELECT min(next) AS next FROM ai_asks WHERE next > $1', [now]),
            (row) => row?.next ?? undefined,
          ),
        begin: ({ base, turn }) =>
          Effect.map(
            db.run('UPDATE ai_asks SET next = NULL WHERE base = $1 AND turn = $2', [base, turn]),
            (count) => count > 0,
          ),
        forget: ({ base, turn }) =>
          Effect.asVoid(db.run('DELETE FROM ai_asks WHERE base = $1 AND turn = $2', [base, turn])),
        fail: ({ base, turn, tries }, problem, next) =>
          Effect.asVoid(
            db.run('UPDATE ai_asks SET problem = $1, tries = $2, next = $3 WHERE base = $4 AND turn = $5', [
              ...[problem, tries + 1, next, base, turn],
            ]),
          ),
        usedOn: (base, day) =>
          Effect.map(db.one('SELECT asked FROM ai_days WHERE base = $1 AND day = $2', [base, day]), (row) =>
            Number(row?.asked ?? 0),
          ),
        count: Effect.fnUntraced(function* (base, day) {
          yield* db.run('DELETE FROM ai_days WHERE base = $1 AND day <> $2', [base, day])
          yield* db.run(
            'INSERT INTO ai_days VALUES ($1, $2, 1) ON CONFLICT (base, day) DO UPDATE SET asked = ai_days.asked + 1',
            [base, day],
          )
        }),
      })
    }),
  )
}
