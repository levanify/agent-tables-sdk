import { Database } from '@agent-kit/database/effect'
import { type AppName, appNames, type Kept, keptIn } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Context, Effect, Layer, Schema } from 'effect'
import { type Fails, orRefuse, refuse } from '../data/refusals.ts'
import { fromJson } from '../data/stored.ts'
import { momentOf } from '../rules/moments.ts'
import { type ConnectionInput, connectionKept } from '../rules/work.ts'
import { Time } from './time.ts'

const mostConnections = 50
const appIn = stored(Schema.Literals(appNames)),
  keptAs = stored(connectionKept)
const savedIn = (about: unknown) => keptAs(fromJson(String(about)))
/** Small and capital letters are the same. */
const named = 'base = $1 AND lower(name) = lower($2::text COLLATE "C")'

/**
 * The connections of bases to other services. Their addresses and keys have to be sent, so they are kept as they are,
 * but nobody gets them back: not in a base, its history or a file.
 */
export class Connections extends Context.Service<
  Connections,
  {
    /**
     * Replaces the one of the same name, however it is written. All of it: a key never goes to a new address by
     * itself. In a turn with the base.
     */
    readonly set: (base: string, given: ConnectionInput) => Effect.Effect<void, Fails>
    /** Says whether there was one. */
    readonly remove: (base: string, name: string) => Effect.Effect<boolean, Fails>
    /** For sending only. */
    readonly find: (
      base: string,
      name: string,
    ) => Effect.Effect<{ readonly app: AppName; readonly kept: Kept } | undefined, Fails>
    /** Without what is secret. The path of an address can be, so only the host is said. */
    readonly list: (
      base: string,
    ) => Effect.Effect<readonly { readonly name: string; readonly app: AppName; readonly host: string }[], Fails>
  }
>()('tables/Connections') {
  static readonly layer = Layer.effect(
    Connections,
    Effect.gen(function* () {
      const db = yield* Database,
        time = yield* Time
      const remove = (base: string, name: string) =>
        Effect.map(db.run(`DELETE FROM connections WHERE ${named}`, [base, name]), (count) => count > 0)
      const list = (base: string) =>
        Effect.map(
          db.all('SELECT name, app, kept FROM connections WHERE base = $1 ORDER BY lower(name)', [base]),
          (rows) =>
            rows.map(({ name, app, kept }) => ({
              name: String(name),
              app: appIn(app),
              host: new URL(savedIn(kept).address).host,
            })),
        )
      return Connections.of({
        remove,
        list,
        set: Effect.fnUntraced(function* (base, { name, app, ...given }): Effect.fn.Return<void, Fails> {
          const read = yield* orRefuse(keptIn(app, given))
          yield* remove(base, name)
          if ((yield* list(base)).length >= mostConnections)
            return yield* refuse('too_large', `A base keeps at most ${mostConnections} connections`)
          yield* db.run('INSERT INTO connections VALUES ($1, $2, $3, $4, $5)', [
            ...[base, name, app, JSON.stringify(read), momentOf(yield* time.now)],
          ])
        }),
        find: (base, name) =>
          Effect.map(db.one(`SELECT app, kept FROM connections WHERE ${named}`, [base, name]), (row) =>
            row === undefined ? undefined : { app: appIn(row.app), kept: savedIn(row.kept) },
          ),
      })
    }),
  )
}
