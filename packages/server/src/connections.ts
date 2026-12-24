import { type AppName, appNames, isRefusal, type Kept, keptIn, type Refusal, refuse } from '@agent-tables/engine'
import { z } from 'zod'
import type { Store } from './store.ts'

const mostConnections = 50
/** What somebody gives for a connection. Which parts it needs depends on the service. */
export const connectionInput = z.strictObject({
  name: z.string().trim().min(1).max(100).describe('What steps call it, such as "Sales channel"'),
  app: z.enum(appNames),
  address: z.string().max(2_000).optional().describe('The webhook URL, or the address of the site'),
  account: z.string().max(300).optional().describe('jira: the email address of the account'),
  token: z.string().max(4_000).optional().describe('jira, github, linear, notion: the token or key'),
})
const kept = z.object({ address: z.string(), account: z.string().optional(), token: z.string().optional() })

/**
 * The connections of bases to other services. Their addresses and keys have to be sent, so they are kept as they are,
 * but nobody gets them back: not in a base, its history or a file.
 */
export class Connections {
  readonly #store: Store
  constructor(store: Store) {
    this.#store = store
  }
  /** Replaces the one of the same name, however it is written. All of it: a key never goes to a new address by itself. */
  set(base: string, { name, app, ...given }: z.output<typeof connectionInput>, now: number): Refusal | undefined {
    const read = keptIn(app, given)
    if (isRefusal(read)) return read
    return this.#store.together(() => {
      this.remove(base, name)
      if (this.list(base).length >= mostConnections)
        return refuse('too_large', `A base keeps at most ${mostConnections} connections`)
      this.#store.run(
        'INSERT INTO connections VALUES (?, ?, ?, ?, ?)',
        base,
        name,
        app,
        JSON.stringify(read),
        new Date(now).toISOString(),
      )
      return undefined
    })
  }
  remove(base: string, name: string): boolean {
    return this.#store.run('DELETE FROM connections WHERE base = ? AND name = ?', base, name) > 0
  }
  /** For sending only. */
  find(base: string, name: string): { readonly app: AppName; readonly kept: Kept } | undefined {
    const row = this.#store.one('SELECT app, kept FROM connections WHERE base = ? AND name = ?', base, name)
    return row === undefined
      ? undefined
      : { app: z.enum(appNames).parse(row.app), kept: kept.parse(JSON.parse(String(row.kept))) }
  }
  /** Without what is secret. The path of an address can be, so only the host is said. */
  list(base: string) {
    return this.#store
      .all('SELECT name, app, kept FROM connections WHERE base = ? ORDER BY name', base)
      .map(({ name, app, kept: about }) => ({
        name: String(name),
        app: z.enum(appNames).parse(app),
        host: new URL(kept.parse(JSON.parse(String(about))).address).host,
      }))
  }
}
