import { timingSafeEqual } from 'node:crypto'
import type { Store } from './store.ts'
import { newToken, printOf } from './tokens.ts'

/** The secrets of webhooks. Only their prints are kept, and each is shown once. */
export class Webhooks {
  readonly #store: Store
  constructor(store: Store) {
    this.#store = store
  }
  /** A new secret. The one before stops working. */
  make(base: string, workflow: string, now: number): string {
    const secret = newToken()
    this.#store.run(
      'INSERT OR REPLACE INTO webhooks VALUES (?, ?, ?, ?)',
      base,
      workflow,
      printOf(secret),
      new Date(now).toISOString(),
    )
    return secret
  }
  /** Takes the same steps whether the base, the workflow or the secret is wrong. */
  opens(base: string, workflow: string, secret: string): boolean {
    const row = this.#store.one('SELECT secret FROM webhooks WHERE base = ? AND workflow = ?', base, workflow),
      wanted = row === undefined ? printOf(newToken()) : String(row.secret)
    const matches = timingSafeEqual(Buffer.from(printOf(secret)), Buffer.from(wanted))
    return matches && row !== undefined
  }
  list(base: string) {
    return this.#store
      .all('SELECT workflow, created FROM webhooks WHERE base = ?', base)
      .map(({ workflow, created }) => ({ workflow: String(workflow), created: String(created) }))
  }
}
