import { createHmac, randomBytes } from 'node:crypto'
import {
  type Base,
  type Change,
  find,
  isRefusal,
  type Refusal,
  refuse,
  reportKinds,
  reportOf,
} from '@agent-tables/engine'
import { z } from 'zod'
import type { Clock } from './clock.ts'
import type { Actor } from './people.ts'
import { notAllowed, post } from './post.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

/** How long to wait before each new try: a report gets about a day. Then the hook stops. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000, 16 * 60 * 60_000]
const mostHooks = 10,
  mostWaiting = 1_000,
  atOnce = 16
export const hookInput = {
  address: z
    .url({ protocol: /^https?$/ })
    .max(2_000)
    .describe('Where reports are sent, with POST'),
  table: z.string().optional().describe('The ID or name of a table. All tables without it'),
  kinds: z.array(z.enum(reportKinds)).min(1).optional().describe('All of them without it'),
}
const wanted = z.object({ table: z.string().optional(), kinds: z.array(z.enum(reportKinds)) })

/**
 * Tells other programs what changed in a base. Each report is signed and tried again like what workflows send. One
 * hook gets its reports one after another in the order of the changes, so one that fails holds up those after it.
 *
 * The headers and the signature follow https://www.standardwebhooks.com, for which there are libraries: the HMAC
 * with SHA-256 of `{webhook-id}.{webhook-timestamp}.{body}`, in base64 after "v1,". The key is what follows
 * "whsec_" in the secret, read as base64.
 */
export class ChangeHooks {
  readonly #store: Store
  readonly #clock: Clock
  readonly #sendTo: readonly string[]
  readonly #mayHear: (base: string, person: string) => Refusal | undefined
  readonly #settled: () => void
  readonly #going = new Set<string>()
  readonly #stop = new AbortController()
  constructor(
    { store, clock, sendTo }: { readonly store: Store; readonly clock: Clock; readonly sendTo: readonly string[] },
    /** Whether somebody may have all changes of a base sent out. Asked when a hook is added and before each report. */
    mayHear: (base: string, person: string) => Refusal | undefined,
    settled: () => void,
  ) {
    this.#store = store
    this.#clock = clock
    this.#sendTo = sendTo
    this.#mayHear = mayHear
    this.#settled = settled
  }
  close(): void {
    this.#stop.abort()
  }

  /** The caller has checked the role. The secret is shown this once. */
  add(actor: Actor, id: string, base: Base, asked: z.output<z.ZodObject<typeof hookInput>>) {
    const no = this.#mayHear(id, actor.person.id),
      { host, username, password } = new URL(asked.address),
      table = asked.table === undefined ? undefined : find('table', base.tables, asked.table)
    if (no !== undefined) return no
    if (isRefusal(table)) return table
    if (!this.#sendTo.includes(host)) return refuse('invalid', notAllowed(host))
    if (username !== '' || password !== '') return refuse('invalid', 'Leave the password out of the address')
    if (this.#rows(id).length >= mostHooks) return refuse('too_large', `A base has at most ${mostHooks} of these`)
    const hook = newId('l_'),
      secret = `whsec_${randomBytes(32).toString('base64')}`,
      about = { ...(table === undefined ? {} : { table: table.id }), kinds: [...new Set(asked.kinds ?? reportKinds)] }
    this.#store.run(
      'INSERT INTO change_hooks VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
      hook,
      id,
      asked.address,
      JSON.stringify(about),
      secret,
      actor.person.id,
      new Date(this.#clock.now()).toISOString(),
    )
    return { hook, secret }
  }
  remove(base: string, hook: string): Refusal | undefined {
    return this.#store.run('DELETE FROM change_hooks WHERE base = ? AND id = ?', base, hook) === 0
      ? refuse('not_there', `There is no ${hook} in this base`)
      : undefined
  }
  #rows(base: string) {
    return this.#store.all('SELECT * FROM change_hooks WHERE base = ? ORDER BY rowid', base)
  }
  /** Without the secret, and only the host of the address, as its path can be a secret too. */
  list(id: string, base: Base) {
    return this.#rows(id).map((row) => {
      const { table, kinds } = wanted.parse(JSON.parse(String(row.wanted))),
        [first] = this.#store.all(
          'SELECT problem, next FROM reports WHERE hook = ? ORDER BY turn LIMIT 1',
          String(row.id),
        )
      const waiting = this.#store.one('SELECT count(*) AS count FROM reports WHERE hook = ?', String(row.id))?.count
      return {
        hook: String(row.id),
        host: new URL(String(row.address)).host,
        ...(table === undefined ? {} : { table: base.tables[table]?.name ?? 'a deleted table' }),
        kinds,
        addedBy: base.people?.[String(row.person)]?.name ?? 'Unknown person',
        created: String(row.created),
        /** Reports that are still to go. */
        waiting: Number(waiting ?? 0),
        ...(typeof first?.problem === 'string'
          ? { problem: first.problem, again: new Date(Number(first.next)).toISOString() }
          : {}),
        /** Why it stopped. It gets nothing more until it is added again. */
        ...(row.stopped === null ? {} : { stopped: String(row.stopped) }),
      }
    })
  }

  /** Notes a change for every hook that wants to hear of it. Says whether there is something to send. */
  note(
    id: string,
    { id: change, revision, at, by, byName, via, says, puts }: Change,
    before: Base,
    after: Base,
  ): boolean {
    let isNoted = false
    for (const row of this.#rows(id)) {
      if (row.stopped !== null) continue
      const hook = String(row.id),
        { changes, more } = reportOf(before, after, puts, wanted.parse(JSON.parse(String(row.wanted))))
      if (changes.length === 0) continue
      const last = this.#store.one('SELECT count(*) AS count, max(turn) AS turn FROM reports WHERE hook = ?', hook)
      if (Number(last?.count ?? 0) >= mostWaiting) {
        this.#stopHook(hook, `More than ${mostWaiting} reports were waiting`)
        continue
      }
      const body = { hook, base: id, change, revision, at, by: { id: by, name: byName }, via, says, changes }
      this.#store.run(
        'INSERT INTO reports VALUES (?, ?, ?, ?, 0, ?, NULL)',
        newId('p_'),
        hook,
        Number(last?.turn ?? 0) + 1,
        JSON.stringify({ ...body, ...(more === 0 ? {} : { more }) }),
        this.#clock.now(),
      )
      isNoted = true
    }
    return isNoted
  }
  #stopHook(hook: string, why: string): void {
    this.#store.together(() => {
      this.#store.run('UPDATE change_hooks SET stopped = ? WHERE id = ?', why, hook)
      this.#store.run('DELETE FROM reports WHERE hook = ?', hook)
    })
  }
  next(): number | undefined {
    const next = this.#store.one(
      `SELECT min(next) AS next FROM reports r WHERE next > ? AND turn = (SELECT min(turn) FROM reports WHERE hook = r.hook)`,
      this.#clock.now(),
    )?.next
    return typeof next === 'number' ? next : undefined
  }
  /** Sends the first report of each hook, if it is due. */
  start(): void {
    const due = this.#store.all(
      `SELECT r.*, h.base, h.address, h.secret, h.person FROM reports r
       JOIN change_hooks h ON h.id = r.hook JOIN bases b ON b.id = h.base
       WHERE r.next <= ? AND b.deleted IS NULL AND r.turn = (SELECT min(turn) FROM reports WHERE hook = r.hook)
       ORDER BY r.next`,
      this.#clock.now(),
    )
    for (const row of due) if (this.#going.size < atOnce && !this.#going.has(String(row.hook))) void this.#send(row)
  }
  async #send(row: Readonly<Record<string, unknown>>): Promise<void> {
    const [id, hook, body, tries] = [String(row.id), String(row.hook), String(row.body), Number(row.tries)]
    this.#going.add(hook)
    try {
      const no = this.#mayHear(String(row.base), String(row.person)),
        time = String(Math.floor(this.#clock.now() / 1_000))
      const { problem, status } =
        no !== undefined
          ? { problem: 'Whoever added this may no longer have the changes of this base', status: 410 }
          : await post(
              {
                method: 'POST',
                url: String(row.address),
                headers: {
                  'Content-Type': 'application/json',
                  'webhook-id': id,
                  'webhook-timestamp': time,
                  'webhook-signature': signatureOf(String(row.secret), id, time, body),
                },
                body,
              },
              this.#sendTo,
              this.#stop.signal,
            )
      if (this.#stop.signal.aborted) return
      const wait = waits[tries]
      if (problem === undefined) this.#store.run('DELETE FROM reports WHERE id = ?', id)
      // 410 is how a receiver says that it wants no more.
      else if (wait === undefined || status === 410)
        this.#stopHook(hook, wait === undefined ? `${problem}, ${tries + 1} times in a row` : problem)
      else
        this.#store.run(
          'UPDATE reports SET tries = ?, next = ?, problem = ? WHERE id = ?',
          tries + 1,
          this.#clock.now() + wait,
          problem,
          id,
        )
    } catch (error) {
      console.error(`Report ${id} could not be noted:`, error)
      return
    }
    this.#going.delete(hook)
    this.#settled()
  }
}
export const signatureOf = (secret: string, id: string, time: string, body: string): string =>
  `v1,${createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
    .update(`${id}.${time}.${body}`)
    .digest('base64')}`
