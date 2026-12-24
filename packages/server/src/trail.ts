import { type Change, goneIn, isAbout, type Put, readChange, touchedIn } from '@agent-tables/engine'
import type { Store } from './store.ts'

const trashKeeps = 30 * 24 * 60 * 60_000
const atOnce = 500
/** The part of a change that is ours already, so a large one need not be checked step by step. */
interface Saved extends Omit<Change, 'puts'> {
  readonly puts: readonly Put[]
}
const savedIn = (row: Readonly<Record<string, unknown>>): Saved => JSON.parse(String(row['content']))

/**
 * Finds the changes of one record, and what was deleted, without reading the whole history. The changes stay
 * the only record of what happened: this keeps pointers to them, and catches up whenever somebody asks.
 */
export class Trail {
  readonly #store: Store
  constructor(store: Store) {
    this.#store = store
  }
  #catchUp(base: string, revision: number): void {
    const known = () => Number(this.#store.one('SELECT revision FROM trails WHERE base = ?', base)?.['revision'] ?? 0)
    if (known() >= revision) return
    this.#store.together(() => {
      for (let from = known(); from < revision; ) {
        const changes = this.#store
          .all(
            'SELECT content FROM changes WHERE base = ? AND revision > ? ORDER BY revision LIMIT ?',
            base,
            from,
            atOnce,
          )
          .map(savedIn)
        const touches = changes.flatMap(({ revision, puts }) => touchedIn(puts).map((id) => [id, revision])),
          // Only the last deletion from a place counts.
          gone = new Map(
            changes.flatMap(({ revision, puts, at, via }) =>
              // What a source no longer has cannot be brought back here.
              via === 'sync' ? [] : goneIn(puts).map((place) => [place, [revision, at]]),
            ),
          )
        this.#store.run(
          `INSERT OR IGNORE INTO touches SELECT ?, value ->> 0, value ->> 1 FROM json_each(?)`,
          base,
          JSON.stringify(touches),
        )
        this.#store.run(
          `INSERT OR REPLACE INTO gone SELECT ?, value ->> 0, value ->> 1, value ->> 2 FROM json_each(?)`,
          base,
          JSON.stringify([...gone].map(([place, said]) => [place, ...said])),
        )
        from = changes.at(-1)?.revision ?? revision
        this.#store.run('INSERT OR REPLACE INTO trails VALUES (?, ?)', base, from)
      }
    })
  }
  /** The changes that say something about a record, newest first, each with only the steps that do. */
  changesOf(
    base: string,
    revision: number,
    table: string,
    record: string,
    before = Number.MAX_SAFE_INTEGER,
    limit = 50,
  ): readonly Change[] {
    this.#catchUp(base, revision)
    return this.#store
      .all(
        `SELECT content FROM changes WHERE base = ? AND revision IN
         (SELECT DISTINCT revision FROM touches WHERE base = ? AND id IN (?, ?) AND revision < ? ORDER BY revision DESC LIMIT ?)
         ORDER BY revision DESC`,
        base,
        base,
        record,
        table,
        before,
        limit,
      )
      .map((row) => {
        const change = savedIn(row)
        return readChange({ ...change, puts: change.puts.filter((put) => isAbout(put, table, record)) })
      })
  }
  /** The places that something was deleted from in the last 30 days, newest first. */
  gone(base: string, revision: number) {
    this.#catchUp(base, revision)
    return this.#store
      .all(
        'SELECT place, revision, at FROM gone WHERE base = ? AND at > ? ORDER BY revision DESC, place',
        base,
        new Date(Date.now() - trashKeeps).toISOString(),
      )
      .map((row) => ({ place: String(row['place']), revision: Number(row['revision']), at: String(row['at']) }))
  }
  /** Reads each change once, for things that were deleted together. */
  reader(base: string): (revision: number) => Saved {
    const read = new Map<number, Saved>()
    return (revision) => {
      let change = read.get(revision)
      if (change === undefined) {
        const row = this.#store.one('SELECT content FROM changes WHERE base = ? AND revision = ?', base, revision)
        if (row === undefined) throw new Error(`Change ${revision} of this base is not there`)
        change = savedIn(row)
        read.set(revision, change)
      }
      return change
    }
  }
}
