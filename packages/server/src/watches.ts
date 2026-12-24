import type { Store } from './store.ts'

/** A record as t_.../r_..., because an ID is only the record's own within its table. */
export const placeOf = (table: string, record: string): string => `${table}/${record}`

/** Who watches which record. Somebody who stopped is kept too, so that a comment does not start it again. */
export class Watches {
  readonly #store: Store
  constructor(store: Store) {
    this.#store = store
  }
  set(person: string, base: string, table: string, record: string, on: boolean): void {
    this.#store.run('INSERT OR REPLACE INTO watches VALUES (?, ?, ?, ?, ?)', base, table, record, person, on ? 1 : 0)
  }
  /** Starts watching, unless the person has once stopped. Says whether that is new. */
  start(person: string, base: string, table: string, record: string): boolean {
    return this.#store.run('INSERT OR IGNORE INTO watches VALUES (?, ?, ?, ?, 1)', base, table, record, person) > 0
  }
  /** Everything the person watches in this base. */
  of(person: string, base: string): readonly string[] {
    return this.#store
      .all('SELECT tbl, record FROM watches WHERE base = ? AND person = ? AND watching = 1', base, person)
      .map((row) => placeOf(String(row['tbl']), String(row['record'])))
  }
  /** Who watches these records, or has stopped. */
  around(base: string, places: ReadonlySet<string>): ReadonlyMap<string, ReadonlyMap<string, boolean>> {
    const found = new Map<string, Map<string, boolean>>()
    if (places.size === 0) return found
    for (const row of this.#store.all(
      `SELECT w.tbl, w.record, w.person, w.watching FROM json_each(?) p
       JOIN watches w ON w.base = ? AND w.tbl = p.value ->> 0 AND w.record = p.value ->> 1`,
      JSON.stringify([...places].map((place) => place.split('/'))),
      base,
    )) {
      const place = placeOf(String(row['tbl']), String(row['record'])),
        people = found.get(place) ?? new Map<string, boolean>()
      found.set(place, people.set(String(row['person']), row['watching'] === 1))
    }
    return found
  }
}
