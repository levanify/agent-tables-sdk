import type { Sql, Transaction } from '@agent-kit/database'
import { type Change, goneIn, isAbout, type Put, readChange, touchedIn } from '@agent-tables/engine'
import type { Database } from './store.ts'

const trashKeeps = 30 * 24 * 60 * 60_000
const atOnce = 500
/** The part of a change that is ours already, so a large one need not be checked step by step. */
interface Saved extends Omit<Change, 'puts'> {
  readonly puts: readonly Put[]
}
/** A place that something was deleted from. */
export interface Gone {
  readonly place: string
  readonly revision: number
  readonly at: string
}
const savedIn = (row: Readonly<Record<string, unknown>>): Saved => JSON.parse(String(row.content))

/**
 * Finds the changes of one record, and what was deleted, without reading the whole history. The changes stay
 * the only record of what happened: this keeps pointers to them, and catches up whenever somebody asks.
 */
export class Trail {
  readonly #db: Database
  constructor(db: Database) {
    this.#db = db
  }
  /** `sql` is for who is in a transaction already. */
  async #catchUp(base: string, revision: number, sql: Transaction | undefined): Promise<void> {
    if ((await this.#known(sql ?? this.#db, base)) >= revision) return
    const catchUp = async (sql: Transaction) => {
      await sql.lock(`trail:${base}`)
      for (let from = await this.#known(sql, base); from < revision; )
        from = await this.#readOn(sql, base, from, revision)
    }
    await (sql === undefined ? this.#db.transaction(catchUp) : catchUp(sql))
  }
  async #known(sql: Sql, base: string): Promise<number> {
    return Number((await sql.one('SELECT revision FROM trails WHERE base = $1', [base]))?.revision ?? 0)
  }
  /** Reads some more changes, and gives how far it came. */
  async #readOn(sql: Sql, base: string, from: number, upTo: number): Promise<number> {
    const rows = await sql.all(
        'SELECT content FROM changes WHERE base = $1 AND revision > $2 AND revision <= $3 ORDER BY revision LIMIT $4',
        [base, from, upTo, atOnce],
      ),
      changes = rows.map(savedIn)
    const touches = changes.flatMap(({ revision, puts }) => touchedIn(puts).map((id) => [id, revision] as const)),
      // Only the last deletion from a place counts.
      gone = new Map(
        changes.flatMap(({ revision, puts, at, via }) =>
          // What a source no longer has cannot be brought back here.
          via === 'sync' ? [] : goneIn(puts).map((place) => [place, { revision, at }] as const),
        ),
      )
    await sql.run(
      `INSERT INTO touches SELECT $1, id, revision::integer FROM unnest($2::text[], $3::text[]) AS t (id, revision)
       ON CONFLICT DO NOTHING`,
      [base, touches.map(([id]) => id), touches.map(([, revision]) => String(revision))],
    )
    await sql.run(
      `INSERT INTO gone SELECT $1, place, revision::integer, at
       FROM unnest($2::text[], $3::text[], $4::text[]) AS t (place, revision, at)
       ON CONFLICT (base, place) DO UPDATE SET revision = excluded.revision, at = excluded.at`,
      [
        ...[base, [...gone.keys()]],
        ...[[...gone.values()].map(({ revision }) => String(revision)), [...gone.values()].map(({ at }) => at)],
      ],
    )
    const to = changes.at(-1)?.revision ?? upTo
    await sql.run('INSERT INTO trails VALUES ($1, $2) ON CONFLICT (base) DO UPDATE SET revision = excluded.revision', [
      base,
      to,
    ])
    return to
  }
  /** The changes that say something about a record, newest first, each with only the steps that do. */
  async changesOf(
    base: string,
    revision: number,
    table: string,
    record: string,
    before = revision + 1,
    limit = 50,
  ): Promise<readonly Change[]> {
    await this.#catchUp(base, revision, undefined)
    const rows = await this.#db.all(
      `SELECT content FROM changes WHERE base = $1 AND revision IN
       (SELECT DISTINCT revision FROM touches WHERE base = $1 AND id IN ($2, $3) AND revision < $4
        ORDER BY revision DESC LIMIT $5)
       ORDER BY revision DESC`,
      [base, record, table, Math.min(before, revision + 1), limit],
    )
    return rows.map((row) => {
      const change = savedIn(row)
      return readChange({ ...change, puts: change.puts.filter((put) => isAbout(put, table, record)) })
    })
  }
  /** The places that something was deleted from in the last 30 days, newest first. */
  async gone(base: string, revision: number, sql?: Transaction): Promise<readonly Gone[]> {
    await this.#catchUp(base, revision, sql)
    const rows = await (sql ?? this.#db).all(
      'SELECT place, revision, at FROM gone WHERE base = $1 AND at > $2 ORDER BY revision DESC, place',
      [base, new Date(Date.now() - trashKeeps).toISOString()],
    )
    return rows.map((row) => ({ place: String(row.place), revision: Number(row.revision), at: String(row.at) }))
  }
  reader(base: string, sql: Sql = this.#db): Reader {
    return new Reader(base, sql)
  }
}
/** Reads each change once, for things that were deleted together. */
export class Reader {
  readonly #base: string
  readonly #sql: Sql
  readonly #read = new Map<number, Saved>()
  constructor(base: string, sql: Sql) {
    this.#base = base
    this.#sql = sql
  }
  async load(revisions: Iterable<number>): Promise<void> {
    const wanted = [...new Set(revisions)].filter((one) => !this.#read.has(one)).map(String)
    if (wanted.length === 0) return
    for (const row of await this.#sql.all(
      'SELECT revision, content FROM changes WHERE base = $1 AND revision = ANY($2::text[]::integer[])',
      [this.#base, wanted],
    ))
      this.#read.set(Number(row.revision), savedIn(row))
  }
  /** One that was loaded. */
  change(revision: number): Saved {
    const change = this.#read.get(revision)
    if (change === undefined) throw new Error(`Change ${revision} of this base is not there`)
    return change
  }
}
