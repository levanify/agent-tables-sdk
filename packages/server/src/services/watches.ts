import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { Context, Effect, Layer } from 'effect'
import { placeOf } from '../rules/news.ts'

/** Who watches which record. Somebody who stopped is kept too, so that a comment does not start it again. */
export class Watches extends Context.Service<
  Watches,
  {
    readonly set: (
      person: string,
      base: string,
      table: string,
      record: string,
      on: boolean,
    ) => Effect.Effect<void, DatabaseError>
    /** Starts watching, unless the person has once stopped. Says whether that is new. */
    readonly start: (
      person: string,
      base: string,
      table: string,
      record: string,
    ) => Effect.Effect<boolean, DatabaseError>
    /** Everything the person watches in this base. */
    readonly of: (person: string, base: string) => Effect.Effect<readonly string[], DatabaseError>
    /** Who watches these records, or has stopped. */
    readonly around: (
      base: string,
      places: ReadonlySet<string>,
    ) => Effect.Effect<ReadonlyMap<string, ReadonlyMap<string, boolean>>, DatabaseError>
  }
>()('tables/Watches') {
  static readonly layer = Layer.effect(
    Watches,
    Effect.gen(function* () {
      const db = yield* Database
      return Watches.of({
        set: (person, base, table, record, on) =>
          Effect.asVoid(
            db.run(
              `INSERT INTO watches VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (base, tbl, record, person) DO UPDATE SET watching = excluded.watching`,
              [base, table, record, person, on],
            ),
          ),
        start: (person, base, table, record) =>
          Effect.map(
            db.run('INSERT INTO watches VALUES ($1, $2, $3, $4, true) ON CONFLICT DO NOTHING', [
              ...[base, table, record, person],
            ]),
            (added) => added > 0,
          ),
        of: (person, base) =>
          Effect.map(
            db.all<{ tbl: string; record: string }>(
              'SELECT tbl, record FROM watches WHERE base = $1 AND person = $2 AND watching ORDER BY tbl, record',
              [base, person],
            ),
            (rows) => rows.map(({ tbl, record }) => placeOf(tbl, record)),
          ),
        around: Effect.fnUntraced(function* (base, places) {
          const found = new Map<string, Map<string, boolean>>()
          if (places.size === 0) return found
          for (const { tbl, record, person, watching } of yield* db.all<{
            tbl: string
            record: string
            person: string
            watching: boolean
          }>(
            `SELECT tbl, record, person, watching FROM watches
             WHERE base = $1 AND tbl || '/' || record = ANY($2) ORDER BY person`,
            [base, [...places]],
          )) {
            const place = placeOf(tbl, record),
              people = found.get(place) ?? new Map<string, boolean>()
            found.set(place, people.set(person, watching))
          }
          return found
        }),
      })
    }),
  )
}
