import { createHmac, randomBytes } from 'node:crypto'
import type { Sql } from '@agent-kit/database'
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
import { stored, urlOf } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import type { Clock } from './clock.ts'
import type { Going } from './going.ts'
import type { Actor } from './people.ts'
import { notAllowed, post } from './post.ts'
import { newId } from './rules/tokens.ts'
import type { Database } from './store.ts'
import type { Turns } from './turns.ts'

/** How long to wait before each new try: a report gets about a day. Then the hook stops. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000, 16 * 60 * 60_000]
const mostHooks = 10,
  mostWaiting = 1_000,
  atOnce = 16
export const hookInput = {
  address: urlOf(/^https?$/)
    .check(Schema.isMaxCodePoints(2_000))
    .annotate({ description: 'Where reports are sent, with POST' }),
  table: Schema.optional(Schema.String).annotate({ description: 'The ID or name of a table. All tables without it' }),
  kinds: Schema.optional(Schema.Array(Schema.Literals(reportKinds)).check(Schema.isMinLength(1))).annotate({
    description: 'All of them without it',
  }),
}
const wanted = Schema.Struct({
  table: Schema.optional(Schema.String),
  kinds: Schema.Array(Schema.Literals(reportKinds)),
})

const wantedIn = stored(wanted)

/**
 * Tells other programs what changed in a base. Each report is signed and tried again like what workflows send. One
 * hook gets its reports one after another in the order of the changes, so one that fails holds up those after it.
 *
 * The headers and the signature follow https://www.standardwebhooks.com, for which there are libraries: the HMAC
 * with SHA-256 of `{webhook-id}.{webhook-timestamp}.{body}`, in base64 after "v1,". The key is what follows
 * "whsec_" in the secret, read as base64.
 */
export class ChangeHooks {
  readonly #db: Database
  readonly #clock: Clock
  readonly #sendTo: readonly string[]
  readonly #mayHear: (base: string, person: string) => Promise<Refusal | undefined>
  readonly #settled: () => void
  readonly #turns: Turns
  readonly #going: Going
  /** The hooks that a report is on its way to. */
  readonly #sending = new Set<string>()
  readonly #stop = new AbortController()
  constructor(
    {
      db,
      turns,
      clock,
      going,
      sendTo,
    }: {
      readonly db: Database
      readonly turns: Turns
      readonly clock: Clock
      readonly going: Going
      readonly sendTo: readonly string[]
    },
    /** Whether somebody may have all changes of a base sent out. Asked before each report. */
    mayHear: (base: string, person: string) => Promise<Refusal | undefined>,
    settled: () => void,
  ) {
    this.#db = db
    this.#turns = turns
    this.#clock = clock
    this.#going = going
    this.#sendTo = sendTo
    this.#mayHear = mayHear
    this.#settled = settled
  }
  close(): void {
    this.#stop.abort()
  }

  /**
   * In a turn with the base. The caller has checked that all of it is open to the actor. The secret is shown this once.
   */
  async add(sql: Sql, actor: Actor, id: string, base: Base, asked: Schema.Struct.Type<typeof hookInput>) {
    const { host, username, password } = new URL(asked.address),
      table = asked.table === undefined ? undefined : find('table', base.tables, asked.table)
    if (isRefusal(table)) return table
    if (!this.#sendTo.includes(host)) return refuse('invalid', notAllowed(host))
    if (username !== '' || password !== '') return refuse('invalid', 'Leave the password out of the address')
    if ((await this.#rows(sql, id)).length >= mostHooks)
      return refuse('too_large', `A base has at most ${mostHooks} of these`)
    const hook = newId('l_'),
      secret = `whsec_${randomBytes(32).toString('base64')}`,
      about = { ...(table === undefined ? {} : { table: table.id }), kinds: [...new Set(asked.kinds ?? reportKinds)] }
    await sql.run('INSERT INTO change_hooks VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)', [
      ...[hook, id, asked.address, JSON.stringify(about), secret, actor.person.id],
      new Date(this.#clock.now()).toISOString(),
    ])
    return { hook, secret }
  }
  async remove(sql: Sql, base: string, hook: string): Promise<Refusal | undefined> {
    return (await sql.run('DELETE FROM change_hooks WHERE base = $1 AND id = $2', [base, hook])) === 0
      ? refuse('not_there', `There is no ${hook} in this base`)
      : undefined
  }
  #rows(sql: Sql, base: string) {
    return sql.all(
      `SELECT h.*, (SELECT count(*) FROM reports WHERE hook = h.id) AS waiting FROM change_hooks h WHERE base = $1
       ORDER BY nr`,
      [base],
    )
  }
  /** Without the secret, and only the host of the address, as its path can be a secret too. */
  async list(id: string, base: Base) {
    const rows = await this.#rows(this.#db, id)
    const firsts = await this.#db.all(
        'SELECT DISTINCT ON (hook) hook, problem, next FROM reports WHERE hook = ANY($1) ORDER BY hook, turn',
        [rows.map((row) => String(row.id))],
      ),
      firstOf = new Map(firsts.map((first) => [String(first.hook), first]))
    return rows.map((row) => {
      const { table, kinds } = wantedIn(JSON.parse(String(row.wanted))),
        first = firstOf.get(String(row.id))
      return {
        hook: String(row.id),
        host: new URL(String(row.address)).host,
        ...(table === undefined ? {} : { table: base.tables[table]?.name ?? 'a deleted table' }),
        kinds,
        addedBy: base.people?.[String(row.person)]?.name ?? 'Unknown person',
        created: String(row.created),
        /** Reports that are still to go. */
        waiting: Number(row.waiting),
        ...(typeof first?.problem === 'string'
          ? { problem: first.problem, again: new Date(Number(first.next)).toISOString() }
          : {}),
        /** Why it stopped. It gets nothing more until it is added again. */
        ...(row.stopped === null ? {} : { stopped: String(row.stopped) }),
      }
    })
  }

  /**
   * Notes a change for every hook that wants to hear of it, in the turn that made it. Says whether there is something
   * to send.
   */
  async note(
    sql: Sql,
    id: string,
    { id: change, revision, at, by, byName, via, says, puts }: Change,
    before: Base,
    after: Base,
  ): Promise<boolean> {
    let isNoted = false
    for (const row of await this.#rows(sql, id)) {
      if (row.stopped !== null) continue
      const hook = String(row.id),
        { changes, more } = reportOf(before, after, puts, wantedIn(JSON.parse(String(row.wanted))))
      if (changes.length === 0) continue
      if (Number(row.waiting) >= mostWaiting) {
        await stopHook(sql, hook, `More than ${mostWaiting} reports were waiting`)
        continue
      }
      const body = { hook, base: id, change, revision, at, by: { id: by, name: byName }, via, says, changes }
      await sql.run(
        `INSERT INTO reports SELECT $1, $2, coalesce(max(turn), 0) + 1, $3, 0, $4, NULL FROM reports WHERE hook = $2`,
        [newId('p_'), hook, JSON.stringify({ ...body, ...(more === 0 ? {} : { more }) }), this.#clock.now()],
      )
      isNoted = true
    }
    return isNoted
  }
  async next(): Promise<number | undefined> {
    const row = await this.#db.one(
      `SELECT min(next) AS next FROM reports r WHERE next > $1
       AND turn = (SELECT min(turn) FROM reports WHERE hook = r.hook)`,
      [this.#clock.now()],
    )
    return typeof row?.next === 'number' ? row.next : undefined
  }
  /** Sends the first report of each hook, if it is due. */
  async start(): Promise<void> {
    // One that arrives while we read is still among what we read.
    const before = new Set(this.#sending)
    const due = await this.#db.all(
      `SELECT r.*, h.base, h.address, h.secret, h.person FROM reports r
       JOIN change_hooks h ON h.id = r.hook JOIN bases b ON b.id = h.base
       WHERE r.next <= $1 AND b.deleted IS NULL AND r.turn = (SELECT min(turn) FROM reports WHERE hook = r.hook)
       ORDER BY r.next, h.nr`,
      [this.#clock.now()],
    )
    for (const row of due) {
      const hook = String(row.hook)
      if (this.#sending.size >= atOnce || before.has(hook)) continue
      this.#sending.add(hook)
      this.#going.start('A report', this.#send(row))
    }
  }
  async #send(row: Readonly<Record<string, unknown>>): Promise<void> {
    const [id, hook, body, tries] = [String(row.id), String(row.hook), String(row.body), Number(row.tries)]
    try {
      const no = await this.#mayHear(String(row.base), String(row.person)),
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
      if (problem === undefined) await this.#db.run('DELETE FROM reports WHERE id = $1', [id])
      // 410 is how a receiver says that it wants no more.
      else if (wait === undefined || status === 410)
        await this.#turns.save(String(row.base), (sql) =>
          stopHook(sql, hook, wait === undefined ? `${problem}, ${tries + 1} times in a row` : problem),
        )
      else
        await this.#db.run('UPDATE reports SET tries = $1, next = $2, problem = $3 WHERE id = $4', [
          ...[tries + 1, this.#clock.now() + wait, problem, id],
        ])
    } catch (error) {
      console.error(`Report ${id} could not be noted:`, error)
      return
    }
    this.#sending.delete(hook)
    this.#settled()
  }
}
async function stopHook(sql: Sql, hook: string, why: string): Promise<void> {
  await sql.run('UPDATE change_hooks SET stopped = $1 WHERE id = $2', [why, hook])
  await sql.run('DELETE FROM reports WHERE hook = $1', [hook])
}
export const signatureOf = (secret: string, id: string, time: string, body: string): string =>
  `v1,${createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
    .update(`${id}.${time}.${body}`)
    .digest('base64')}`
