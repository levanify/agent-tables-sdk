import type { Database } from './store.ts'

/** A record as t_.../r_..., because an ID is only the record's own within its table. */
export const placeOf = (table: string, record: string): string => `${table}/${record}`

/** Who watches which record. Somebody who stopped is kept too, so that a comment does not start it again. */
export class Watches {
  readonly #db: Database
  constructor(db: Database) {
    this.#db = db
  }
  async set(person: string, base: string, table: string, record: string, on: boolean): Promise<void> {
    await this.#db.run(
      `INSERT INTO watches VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (base, tbl, record, person) DO UPDATE SET watching = excluded.watching`,
      [base, table, record, person, on],
    )
  }
  /** Starts watching, unless the person has once stopped. Says whether that is new. */
  async start(person: string, base: string, table: string, record: string): Promise<boolean> {
    const added = await this.#db.run('INSERT INTO watches VALUES ($1, $2, $3, $4, true) ON CONFLICT DO NOTHING', [
      ...[base, table, record, person],
    ])
    return added > 0
  }
  /** Everything the person watches in this base. */
  async of(person: string, base: string): Promise<readonly string[]> {
    const rows = await this.#db.all(
      'SELECT tbl, record FROM watches WHERE base = $1 AND person = $2 AND watching ORDER BY tbl, record',
      [base, person],
    )
    return rows.map((row) => placeOf(String(row.tbl), String(row.record)))
  }
  /** Who watches these records, or has stopped. */
  async around(base: string, places: ReadonlySet<string>): Promise<ReadonlyMap<string, ReadonlyMap<string, boolean>>> {
    const found = new Map<string, Map<string, boolean>>()
    if (places.size === 0) return found
    for (const row of await this.#db.all(
      `SELECT tbl, record, person, watching FROM watches
       WHERE base = $1 AND tbl || '/' || record = ANY($2) ORDER BY person`,
      [base, [...places]],
    )) {
      const place = placeOf(String(row.tbl), String(row.record)),
        people = found.get(place) ?? new Map<string, boolean>()
      found.set(place, people.set(String(row.person), row.watching === true))
    }
    return found
  }
}
