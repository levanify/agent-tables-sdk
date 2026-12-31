import type { Sql } from '@agent-kit/database'
import {
  appNames,
  appRequest,
  apps,
  isEmailAddress,
  isRefusal,
  type Letter,
  type Refusal,
  refuse,
  type Sending,
  sizeText,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import type { Clock } from './clock.ts'
import type { Connections } from './connections.ts'
import type { Going } from './going.ts'
import { type Mail, refusedFor } from './mail.ts'
import { type Answer, post } from './post.ts'
import { newId } from './rules/tokens.ts'
import type { Runs } from './runs.ts'
import type { Database } from './store.ts'

/** How long to wait before each new try. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000]
const mostWaiting = 1_000,
  atOnce = 32,
  atOnceForABase = 2,
  /** Emails of one base in a day. */
  mostMail = 500,
  mostToRead = 10_000_000
export const noMail = 'This server has no mail set up. Its owner can do that with SMTP_URL and MAIL_FROM'
const request = Schema.Struct({
  method: Schema.String,
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  body: Schema.optional(Schema.String),
})
const letter = Schema.Struct({
  to: Schema.Union([Schema.Struct({ address: Schema.String }), Schema.Struct({ person: Schema.String })]),
  subject: Schema.String,
  text: Schema.String,
})
const posting = Schema.Struct({
  app: Schema.Literals(appNames),
  connection: Schema.String,
  fields: Schema.Record(Schema.String, Schema.String),
})
const waiting = Schema.Union([request, letter, posting])
const waitingIn = stored(waiting)
const isLetter = (one: Sending): one is Letter => 'subject' in one
/** What the sends are made of and go out with. */
export interface Means {
  readonly db: Database
  readonly runs: Runs
  readonly clock: Clock
  readonly going: Going
  readonly connections: Connections
  /** Undefined if this server has no mail set up. */
  readonly mail: Mail | undefined
  /** The hosts that may be sent to. */
  readonly sendTo: readonly string[]
  /** The email address of somebody who can open the base. */
  readonly addressOf: (base: string, person: string) => Promise<string | undefined>
}

/**
 * Sends what workflows have to say to other servers. What waits is in the database, so a restart loses
 * nothing. One that was on its way when the server stopped is sent again, with the same Idempotency-Key.
 */
export class Sends {
  readonly #db: Database
  readonly #runs: Runs
  readonly #clock: Clock
  readonly #connections: Connections
  readonly #mail: Mail | undefined
  readonly #addressOf: Means['addressOf']
  readonly #sendTo: readonly string[]
  readonly #isOn: (base: string, workflow: string) => Promise<boolean>
  readonly #settled: () => void
  readonly #going: Going
  /** The sends that are on their way, with their base. */
  readonly #sending = new Map<string, string>()
  readonly #stop = new AbortController()
  constructor(
    { db, runs, clock, going, connections, mail, sendTo, addressOf }: Means,
    isOn: (base: string, workflow: string) => Promise<boolean>,
    settled: () => void,
  ) {
    this.#db = db
    this.#runs = runs
    this.#clock = clock
    this.#going = going
    this.#connections = connections
    this.#mail = mail
    this.#addressOf = addressOf
    this.#sendTo = sendTo
    this.#isOn = isOn
    this.#settled = settled
  }
  close(): void {
    this.#stop.abort()
  }

  /** Why these cannot be taken on, if they cannot. In a turn with the base, like what follows. */
  async tooMany(sql: Sql, base: string, messages: readonly Sending[]): Promise<string | undefined> {
    if (messages.length === 0) return undefined
    const waiting = Number((await sql.one('SELECT count(*) AS count FROM sends WHERE base = $1', [base]))?.count)
    if (waiting + messages.length > mostWaiting)
      return `A base has at most ${mostWaiting} messages waiting to be sent, and there are ${waiting}. Nothing was done`
    const letters = messages.filter(isLetter).length,
      today = await this.#mailToday(sql, base)
    return letters > 0 && today + letters > mostMail
      ? `A base sends at most ${mostMail} emails a day, and today there were ${today}. Nothing was done`
      : undefined
  }
  get #day(): string {
    return new Date(this.#clock.now()).toISOString().slice(0, 10)
  }
  async #mailToday(sql: Sql, base: string): Promise<number> {
    const row = await sql.one('SELECT count FROM mail_days WHERE base = $1 AND day = $2', [base, this.#day])
    return Number(row?.count ?? 0)
  }
  async add(sql: Sql, base: string, workflow: string, run: string, messages: readonly Sending[]): Promise<void> {
    const letters = messages.filter(isLetter).length
    if (letters > 0) {
      await sql.run(
        `INSERT INTO mail_days VALUES ($1, $2, $3)
         ON CONFLICT (base, day) DO UPDATE SET count = mail_days.count + excluded.count`,
        [base, this.#day, letters],
      )
      await sql.run('DELETE FROM mail_days WHERE base = $1 AND day <> $2', [base, this.#day])
    }
    for (const { step, ...message } of messages)
      await sql.run('INSERT INTO sends VALUES ($1, $2, $3, $4, $5, $6, 0, $7)', [
        ...[newId('p_'), base, workflow, run, step, JSON.stringify(message), this.#clock.now()],
      ])
  }
  async drop(sql: Sql, run: string): Promise<void> {
    await sql.run('DELETE FROM sends WHERE run = $1', [run])
  }
  /** When the next one is due that is not due yet. */
  async next(): Promise<number | undefined> {
    const row = await this.#db.one('SELECT min(next) AS next FROM sends WHERE next > $1', [this.#clock.now()])
    return typeof row?.next === 'number' ? row.next : undefined
  }
  /** Starts what is due, a few at a time, so that one base or one slow host does not hold up the rest. */
  async start(): Promise<void> {
    const now = this.#clock.now()
    const bases = await this.#db.all(
      `SELECT s.base FROM sends s JOIN bases b ON b.id = s.base WHERE s.next <= $1 AND b.deleted IS NULL
       GROUP BY s.base ORDER BY random()`,
      [now],
    )
    for (const { base } of bases) {
      // One that arrives while we read is still among what we read.
      const before = new Map(this.#sending)
      const rows = await this.#db.all('SELECT * FROM sends WHERE base = $1 AND next <= $2 ORDER BY next, nr LIMIT $3', [
        ...[String(base), now, atOnceForABase],
      ])
      const sending = [...before.values()].filter((one) => one === base).length,
        free = rows.filter(({ id }) => !before.has(String(id))).slice(0, atOnceForABase - sending)
      for (const row of free) {
        if (this.#sending.size >= atOnce) return
        this.#sending.set(String(row.id), String(base))
        this.#going.start('A send', this.#send(row))
      }
    }
  }
  async #send(row: Readonly<Record<string, unknown>>): Promise<void> {
    const id = String(row.id),
      base = String(row.base),
      tries = Number(row.tries)
    try {
      const { problem, tryAgain = false } = (await this.#isOn(base, String(row.workflow)))
        ? await this.#deliver(base, id, waitingIn(JSON.parse(String(row.request))))
        : { problem: 'The workflow was turned off before this was sent' }
      if (this.#stop.signal.aborted) return
      const wait = tryAgain ? waits[tries] : undefined,
        again = wait === undefined ? undefined : this.#clock.now() + wait
      await this.#db.transaction(async (sql) => {
        if (again === undefined) await sql.run('DELETE FROM sends WHERE id = $1', [id])
        else await sql.run('UPDATE sends SET tries = $1, next = $2 WHERE id = $3', [tries + 1, again, id])
        await this.#runs.sent(sql, String(row.run), Number(row.step), problem, again)
      })
    } catch (error) {
      // It is still in the database, and is tried again after a restart.
      console.error(`Send ${id} could not be noted:`, error)
      return
    }
    this.#sending.delete(id)
    this.#settled()
  }
  async #deliver(base: string, id: string, what: typeof waiting.Type): Promise<Answer> {
    if ('url' in what)
      return post(
        {
          ...what,
          headers: await this.#headersFor(base, new URL(what.url).host, { ...what.headers, 'Idempotency-Key': id }),
        },
        this.#sendTo,
        this.#stop.signal,
      )
    if ('subject' in what) return this.#mailTo(base, what)
    const { app, connection, fields } = what,
      found = await this.#connections.find(base, connection),
      { title, wrong } = apps[app]
    if (found === undefined) return { problem: `There is no connection called ${connection} in this base` }
    if (found.app !== app)
      return { problem: `The connection ${connection} is for ${apps[found.app].title}, not ${title}` }
    const made = appRequest(app, found.kept, fields)
    if (isRefusal(made)) return { problem: made.message }
    const headers = { 'Content-Type': 'application/json', ...made.headers, 'Idempotency-Key': id }
    return post(
      { method: 'POST', url: made.url, headers, body: JSON.stringify(made.body) },
      this.#sendTo,
      this.#stop.signal,
      wrong,
    )
  }
  async #mailTo(base: string, { to, subject, text }: typeof letter.Type): Promise<Answer> {
    if (this.#mail === undefined) return { problem: noMail }
    const address = 'person' in to ? await this.#addressOf(base, to.person) : to.address
    if (address === '') return { problem: 'Nobody here has an email address. Write the address itself' }
    if (address === undefined) return { problem: 'This person can no longer open the base' }
    if (!isEmailAddress(address)) return { problem: `"${address.slice(0, 100)}" is not an email address` }
    try {
      await this.#mail({ to: address, subject, text })
      return {}
    } catch (error) {
      const code = refusedFor(error)
      return code === undefined
        ? { problem: 'The mail server did not take this', tryAgain: true }
        : { problem: `The mail server refused this, with the code ${code}` }
    }
  }

  /** Reads text from a host that may be sent to, with the same care: no other host, no redirects and no waiting. */
  async read(base: string, url: string): Promise<string | Refusal> {
    const { host } = new URL(url)
    if (!this.#sendTo.includes(host))
      return refuse('not_allowed', `This server does not read from ${host}. Its owner can allow that with SEND_TO`)
    try {
      const response = await fetch(url, {
        headers: await this.#headersFor(base, host, { Accept: 'text/csv, text/plain;q=0.9, */*;q=0.1' }),
        redirect: 'manual',
        signal: AbortSignal.any([this.#stop.signal, AbortSignal.timeout(20_000)]),
      })
      const { status } = response
      if (!response.ok) {
        await response.body?.cancel()
        return refuse(
          'not_there',
          status >= 300 && status < 400
            ? `${host} wants this read from somewhere else, which is not done`
            : `${host} answered ${status}`,
        )
      }
      const parts: Uint8Array[] = []
      let size = 0
      for await (const part of response.body ?? []) {
        size += part.length
        // Leaving the loop ends the request.
        if (size > mostToRead) return refuse('too_large', `${host} sent more than ${sizeText(mostToRead)}`)
        parts.push(part)
      }
      return new TextDecoder().decode(Buffer.concat(parts))
    } catch {
      return refuse('not_there', `${host} did not answer`)
    }
  }
  async #headersFor(base: string, host: string, given: Readonly<Record<string, string>>): Promise<Headers> {
    const headers = new Headers(given)
    for (const { name, value } of await this.#db.all(
      'SELECT name, value FROM secret_headers WHERE base = $1 AND host = $2',
      [base, host],
    ))
      headers.set(String(name), String(value))
    return headers
  }
  /** Headers with a key or password go only to the host they were given for, and nobody can read them again. */
  async setSecret(sql: Sql, base: string, host: string, name: string, value: string | null): Promise<void> {
    // One name, however it is written.
    await sql.run(
      'DELETE FROM secret_headers WHERE base = $1 AND host = $2 AND lower(name) = lower($3::text COLLATE "C")',
      [base, host, name],
    )
    if (value !== null) await sql.run('INSERT INTO secret_headers VALUES ($1, $2, $3, $4)', [base, host, name, value])
  }
  async secrets(base: string, sql: Sql = this.#db) {
    const rows = await sql.all('SELECT host, name FROM secret_headers WHERE base = $1 ORDER BY host, name', [base])
    return rows.map(({ host, name }) => ({ host: String(host), name: String(name) }))
  }
}
