import { timingSafeEqual } from 'node:crypto'
import { newToken, printOf } from './rules/tokens.ts'
import type { Database } from './store.ts'

/** The secrets of webhooks. Only their prints are kept, and each is shown once. */
export class Webhooks {
  readonly #db: Database
  constructor(db: Database) {
    this.#db = db
  }
  /** A new secret. The one before stops working. */
  async make(base: string, workflow: string, now: number): Promise<string> {
    const secret = newToken()
    await this.#db.run(
      `INSERT INTO webhooks VALUES ($1, $2, $3, $4)
       ON CONFLICT (base, workflow) DO UPDATE SET secret = excluded.secret, created = excluded.created`,
      [base, workflow, printOf(secret), new Date(now).toISOString()],
    )
    return secret
  }
  /** Takes the same steps whether the base, the workflow or the secret is wrong. */
  async opens(base: string, workflow: string, secret: string): Promise<boolean> {
    const row = await this.#db.one('SELECT secret FROM webhooks WHERE base = $1 AND workflow = $2', [base, workflow]),
      wanted = row === undefined ? printOf(newToken()) : String(row.secret)
    const matches = timingSafeEqual(Buffer.from(printOf(secret)), Buffer.from(wanted))
    return matches && row !== undefined
  }
  async list(base: string) {
    const rows = await this.#db.all(
      'SELECT workflow, created FROM webhooks WHERE base = $1 ORDER BY created, workflow',
      [base],
    )
    return rows.map(({ workflow, created }) => ({ workflow: String(workflow), created: String(created) }))
  }
}
