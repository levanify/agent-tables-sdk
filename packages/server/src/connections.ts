import type { Sql } from '@agent-kit/database'
import { type AppName, appNames, isRefusal, type Kept, keptIn, type Refusal, refuse } from '@agent-tables/engine'
import { stored, text, trimmedText } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import type { Database } from './store.ts'

const mostConnections = 50
/** What somebody gives for a connection. Which parts it needs depends on the service. */
export const connectionInput = Schema.Struct({
  name: trimmedText(100, 1).annotate({ description: 'What steps call it, such as "Sales channel"' }),
  app: Schema.Literals(appNames),
  address: Schema.optional(text(2_000)).annotate({ description: 'The webhook URL, or the address of the site' }),
  account: Schema.optional(text(300)).annotate({ description: 'jira: the email address of the account' }),
  token: Schema.optional(text(4_000)).annotate({ description: 'jira, github, linear, notion: the token or key' }),
})
const appIn = stored(Schema.Literals(appNames))
const kept = Schema.Struct({
  address: Schema.String,
  account: Schema.optional(Schema.String),
  token: Schema.optional(Schema.String),
})

/**
 * The connections of bases to other services. Their addresses and keys have to be sent, so they are kept as they are,
 * but nobody gets them back: not in a base, its history or a file.
 */
const keptAs = stored(kept)
const savedIn = (about: unknown) => keptAs(JSON.parse(String(about)))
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
    { name, app, ...given }: typeof connectionInput.Type,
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
    return row === undefined ? undefined : { app: appIn(row.app), kept: savedIn(row.kept) }
  }
  /** Without what is secret. The path of an address can be, so only the host is said. */
  async list(base: string, sql: Sql = this.#db) {
    const rows = await sql.all('SELECT name, app, kept FROM connections WHERE base = $1 ORDER BY lower(name)', [base])
    return rows.map(({ name, app, kept: about }) => ({
      name: String(name),
      app: appIn(app),
      host: new URL(savedIn(about).address).host,
    }))
  }
}
/** Small and capital letters are the same. */
const named = 'base = $1 AND lower(name) = lower($2::text COLLATE "C")'
