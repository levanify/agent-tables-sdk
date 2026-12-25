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
import { z } from 'zod'
import type { Clock } from './clock.ts'
import type { Connections } from './connections.ts'
import { type Mail, refusedFor } from './mail.ts'
import { type Answer, post } from './post.ts'
import type { Runs } from './runs.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

/** How long to wait before each new try. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000]
const mostWaiting = 1_000,
  atOnce = 32,
  atOnceForABase = 2,
  /** Emails of one base in a day. */
  mostMail = 500,
  mostToRead = 10_000_000
export const noMail = 'This server has no mail set up. Its owner can do that with SMTP_URL and MAIL_FROM'
const request = z.object({
  method: z.string(),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string().optional(),
})
const letter = z.object({
  to: z.union([z.object({ address: z.string() }), z.object({ person: z.string() })]),
  subject: z.string(),
  text: z.string(),
})
const posting = z.object({ app: z.enum(appNames), connection: z.string(), fields: z.record(z.string(), z.string()) })
const waiting = z.union([request, letter, posting])
const isLetter = (one: Sending): one is Letter => 'subject' in one
/** What the sends are made of and go out with. */
export interface Means {
  readonly store: Store
  readonly runs: Runs
  readonly clock: Clock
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
  readonly #store: Store
  readonly #runs: Runs
  readonly #clock: Clock
  readonly #connections: Connections
  readonly #mail: Mail | undefined
  readonly #addressOf: Means['addressOf']
  readonly #sendTo: readonly string[]
  readonly #isOn: (base: string, workflow: string) => boolean
  readonly #settled: () => void
  /** The sends that are on their way, with their base. */
  readonly #going = new Map<string, string>()
  readonly #stop = new AbortController()
  constructor(
    { store, runs, clock, connections, mail, sendTo, addressOf }: Means,
    isOn: (base: string, workflow: string) => boolean,
    settled: () => void,
  ) {
    this.#store = store
    this.#runs = runs
    this.#clock = clock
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

  /** Why these cannot be taken on, if they cannot. */
  tooMany(base: string, messages: readonly Sending[]): string | undefined {
    if (messages.length === 0) return undefined
    const waiting = Number(this.#store.one('SELECT count(*) AS count FROM sends WHERE base = ?', base)?.count)
    if (waiting + messages.length > mostWaiting)
      return `A base has at most ${mostWaiting} messages waiting to be sent, and there are ${waiting}. Nothing was done`
    const letters = messages.filter(isLetter).length,
      today = this.#mailToday(base)
    return letters > 0 && today + letters > mostMail
      ? `A base sends at most ${mostMail} emails a day, and today there were ${today}. Nothing was done`
      : undefined
  }
  get #day(): string {
    return new Date(this.#clock.now()).toISOString().slice(0, 10)
  }
  #mailToday(base: string): number {
    const row = this.#store.one('SELECT count FROM mail_days WHERE base = ? AND day = ?', base, this.#day)
    return Number(row?.count ?? 0)
  }
  add(base: string, workflow: string, run: string, messages: readonly Sending[]): void {
    const letters = messages.filter(isLetter).length
    if (letters > 0) {
      const count = this.#mailToday(base) + letters
      this.#store.run('DELETE FROM mail_days WHERE base = ?', base)
      this.#store.run('INSERT INTO mail_days VALUES (?, ?, ?)', base, this.#day, count)
    }
    for (const { step, ...message } of messages)
      this.#store.run(
        'INSERT INTO sends VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
        newId('p_'),
        base,
        workflow,
        run,
        step,
        JSON.stringify(message),
        this.#clock.now(),
      )
  }
  drop(run: string): void {
    this.#store.run('DELETE FROM sends WHERE run = ?', run)
  }
  /** When the next one is due that is not due yet. */
  next(): number | undefined {
    const next = this.#store.one('SELECT min(next) AS next FROM sends WHERE next > ?', this.#clock.now())?.next
    return typeof next === 'number' ? next : undefined
  }
  /** Starts what is due, a few at a time, so that one base or one slow host does not hold up the rest. */
  start(): void {
    const now = this.#clock.now()
    const bases = this.#store.all(
      'SELECT s.base FROM sends s JOIN bases b ON b.id = s.base WHERE s.next <= ? AND b.deleted IS NULL GROUP BY s.base ORDER BY random()',
      now,
    )
    for (const { base } of bases) {
      const going = [...this.#going.values()].filter((one) => one === base).length
      const rows = this.#store.all(
        'SELECT * FROM sends WHERE base = ? AND next <= ? ORDER BY next, rowid LIMIT ?',
        String(base),
        now,
        atOnceForABase,
      )
      const free = rows.filter(({ id }) => !this.#going.has(String(id))).slice(0, atOnceForABase - going)
      for (const row of free) if (this.#going.size < atOnce) void this.#send(row)
    }
  }
  async #send(row: Readonly<Record<string, unknown>>): Promise<void> {
    const id = String(row.id),
      base = String(row.base),
      tries = Number(row.tries)
    this.#going.set(id, base)
    try {
      const { problem, tryAgain = false } = this.#isOn(base, String(row.workflow))
        ? await this.#deliver(base, id, waiting.parse(JSON.parse(String(row.request))))
        : { problem: 'The workflow was turned off before this was sent' }
      if (this.#stop.signal.aborted) return
      const wait = tryAgain ? waits[tries] : undefined,
        again = wait === undefined ? undefined : this.#clock.now() + wait
      this.#store.together(() => {
        if (again === undefined) this.#store.run('DELETE FROM sends WHERE id = ?', id)
        else this.#store.run('UPDATE sends SET tries = ?, next = ? WHERE id = ?', tries + 1, again, id)
        this.#runs.sent(String(row.run), Number(row.step), problem, again)
      })
    } catch (error) {
      // It is still in the database, and is tried again after a restart.
      console.error(`Send ${id} could not be noted:`, error)
      return
    }
    this.#going.delete(id)
    this.#settled()
  }
  #deliver(base: string, id: string, what: z.output<typeof waiting>): Promise<Answer> | Answer {
    if ('url' in what)
      return post(
        {
          ...what,
          headers: this.#headersFor(base, new URL(what.url).host, { ...what.headers, 'Idempotency-Key': id }),
        },
        this.#sendTo,
        this.#stop.signal,
      )
    if ('subject' in what) return this.#mailTo(base, what)
    const { app, connection, fields } = what,
      found = this.#connections.find(base, connection),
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
  async #mailTo(base: string, { to, subject, text }: z.output<typeof letter>): Promise<Answer> {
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
        headers: this.#headersFor(base, host, { Accept: 'text/csv, text/plain;q=0.9, */*;q=0.1' }),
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
  #headersFor(base: string, host: string, given: Readonly<Record<string, string>>): Headers {
    const headers = new Headers(given)
    for (const { name, value } of this.#store.all(
      'SELECT name, value FROM secret_headers WHERE base = ? AND host = ?',
      base,
      host,
    ))
      headers.set(String(name), String(value))
    return headers
  }
  /** Headers with a key or password go only to the host they were given for, and nobody can read them again. */
  setSecret(base: string, host: string, name: string, value: string | null): void {
    // One name, however it is written.
    this.#store.run(
      'DELETE FROM secret_headers WHERE base = ? AND host = ? AND lower(name) = lower(?)',
      base,
      host,
      name,
    )
    if (value !== null) this.#store.run('INSERT INTO secret_headers VALUES (?, ?, ?, ?)', base, host, name, value)
  }
  secrets(base: string) {
    return this.#store
      .all('SELECT host, name FROM secret_headers WHERE base = ? ORDER BY host, name', base)
      .map(({ host, name }) => ({ host: String(host), name: String(name) }))
  }
}
