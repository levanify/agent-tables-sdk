import { timingSafeEqual } from 'node:crypto'
import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { Context, Effect, Layer } from 'effect'
import { momentOf } from '../rules/moments.ts'
import { newToken, printOf } from '../rules/tokens.ts'
import { Time } from './time.ts'

/** The secrets of webhooks. Only their prints are kept, and each is shown once. */
export class Webhooks extends Context.Service<
  Webhooks,
  {
    /** A new secret. The one before stops working. */
    readonly make: (base: string, workflow: string) => Effect.Effect<string, DatabaseError>
    /** Takes the same steps whether the base, the workflow or the secret is wrong. */
    readonly opens: (base: string, workflow: string, secret: string) => Effect.Effect<boolean, DatabaseError>
    readonly list: (
      base: string,
    ) => Effect.Effect<readonly { readonly workflow: string; readonly created: string }[], DatabaseError>
  }
>()('tables/Webhooks') {
  static readonly layer = Layer.effect(
    Webhooks,
    Effect.gen(function* () {
      const db = yield* Database,
        time = yield* Time
      return Webhooks.of({
        make: Effect.fnUntraced(function* (base, workflow) {
          const secret = newToken()
          yield* db.run(
            `INSERT INTO webhooks VALUES ($1, $2, $3, $4)
             ON CONFLICT (base, workflow) DO UPDATE SET secret = excluded.secret, created = excluded.created`,
            [base, workflow, printOf(secret), momentOf(yield* time.now)],
          )
          return secret
        }),
        opens: (base, workflow, secret) =>
          Effect.map(
            db.one('SELECT secret FROM webhooks WHERE base = $1 AND workflow = $2', [base, workflow]),
            (row) => {
              const wanted = row === undefined ? printOf(newToken()) : String(row.secret),
                matches = timingSafeEqual(Buffer.from(printOf(secret)), Buffer.from(wanted))
              return matches && row !== undefined
            },
          ),
        list: (base) =>
          Effect.map(
            db.all('SELECT workflow, created FROM webhooks WHERE base = $1 ORDER BY created, workflow', [base]),
            (rows) => rows.map(({ workflow, created }) => ({ workflow: String(workflow), created: String(created) })),
          ),
      })
    }),
  )
}
