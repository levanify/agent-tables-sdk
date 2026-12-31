import type { Sql } from '@agent-kit/database'
import { type AppName, appNames, isRefusal, type Kept, keptIn, type Refusal, refuse } from '@agent-tables/engine'
import { z } from 'zod'
import type { Database } from './store.ts'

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
  readonly #db: Database
  constructor(db: Database) {
    this.#db = db
  }
  /**
   * Replaces the one of the same name, however it is written. All of it: a key never goes to a new address by itself.
   * In a turn with the base.
   */
  async set(
    sql: Sql,
    base: string,
    { name, app, ...given }: z.output<typeof connectionInput>,
    now: number,
  ): Promise<Refusal | undefined> {
    const read = keptIn(app, given)
    if (isRefusal(read)) return read
    await this.remove(sql, base, name)
    if ((await this.list(base, sql)).length >= mostConnections)
      return refuse('too_large', `A base keeps at most ${mostConnections} connections`)
    await sql.run('INSERT INTO connections VALUES ($1, $2, $3, $4, $5)', [
      ...[base, name, app, JSON.stringify(read), new Date(now).toISOString()],
    ])
    return undefined
  }
  async remove(sql: Sql, base: string, name: string): Promise<boolean> {
    return (await sql.run(`DELETE FROM connections WHERE ${named}`, [base, name])) > 0
  }
  /** For sending only. */
  async find(base: string, name: string): Promise<{ readonly app: AppName; readonly kept: Kept } | undefined> {
    const row = await this.#db.one(`SELECT app, kept FROM connections WHERE ${named}`, [base, name])
    return row === undefined
      ? undefined
      : { app: z.enum(appNames).parse(row.app), kept: kept.parse(JSON.parse(String(row.kept))) }
  }
  /** Without what is secret. The path of an address can be, so only the host is said. */
  async list(base: string, sql: Sql = this.#db) {
    const rows = await sql.all('SELECT name, app, kept FROM connections WHERE base = $1 ORDER BY lower(name)', [base])
    return rows.map(({ name, app, kept: about }) => ({
      name: String(name),
      app: z.enum(appNames).parse(app),
      host: new URL(kept.parse(JSON.parse(String(about))).address).host,
    }))
  }
}
/** Small and capital letters are the same. */
const named = 'base = $1 AND lower(name) = lower($2::text COLLATE "C")'
