import { type Message, type Refusal, refuse, sizeText } from '@agent-tables/engine'
import { z } from 'zod'
import type { Clock } from './clock.ts'
import type { Runs } from './runs.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

/** How long to wait before each new try. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000]
const mostWaiting = 1_000,
  atOnce = 32,
  atOnceForABase = 2,
  mostToRead = 10_000_000
const request = z.object({
  method: z.string(),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string().optional(),
})
interface Answer {
  readonly problem?: string
  /** Whether it may work later. */
  readonly tryAgain?: boolean
}

/**
 * Sends what workflows have to say to other servers. What waits is in the database, so a restart loses
 * nothing. One that was on its way when the server stopped is sent again, with the same Idempotency-Key.
 */
export class Sends {
  readonly #store: Store
  readonly #runs: Runs
  readonly #clock: Clock
  /** The hosts that may be sent to. Without this list, a workflow could reach the server's own network. */
  readonly #sendTo: readonly string[]
  readonly #isOn: (base: string, workflow: string) => boolean
  readonly #settled: () => void
  /** The sends that are on their way, with their base. */
  readonly #going = new Map<string, string>()
  readonly #stop = new AbortController()
  constructor(
    { store, runs, clock }: { readonly store: Store; readonly runs: Runs; readonly clock: Clock },
    sendTo: readonly string[],
    isOn: (base: string, workflow: string) => boolean,
    settled: () => void,
  ) {
    this.#store = store
    this.#runs = runs
    this.#clock = clock
    this.#sendTo = sendTo
    this.#isOn = isOn
    this.#settled = settled
  }
  close(): void {
    this.#stop.abort()
  }

  /** Why these cannot be taken on, if they cannot. */
  tooMany(base: string, messages: readonly Message[]): string | undefined {
    if (messages.length === 0) return undefined
    const waiting = Number(this.#store.one('SELECT count(*) AS count FROM sends WHERE base = ?', base)?.count)
    return waiting + messages.length > mostWaiting
      ? `A base has at most ${mostWaiting} messages waiting to be sent, and there are ${waiting}. Nothing was done`
      : undefined
  }
  add(base: string, workflow: string, run: string, messages: readonly Message[]): void {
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
        ? await this.#post(base, id, request.parse(JSON.parse(String(row.request))))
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
  async #post(base: string, id: string, { method, url, headers, body }: z.output<typeof request>): Promise<Answer> {
    const { host } = new URL(url)
    if (!this.#sendTo.includes(host))
      return { problem: `This server does not send to ${host}. Its owner can allow that with SEND_TO` }
    try {
      const response = await fetch(url, {
        method,
        headers: this.#headersFor(base, host, { ...headers, 'Idempotency-Key': id }),
        ...(body === undefined ? {} : { body }),
        redirect: 'manual',
        signal: AbortSignal.any([this.#stop.signal, AbortSignal.timeout(10_000)]),
      })
      await response.body?.cancel()
      if (response.ok) return {}
      const { status } = response
      if (status >= 300 && status < 400) return { problem: `${host} wants this sent somewhere else, which is not done` }
      return { problem: `${host} answered ${status}`, tryAgain: status >= 500 || [408, 425, 429].includes(status) }
    } catch {
      return { problem: `${host} did not answer`, tryAgain: true }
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
