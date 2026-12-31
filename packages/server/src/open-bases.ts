import type { Sql } from '@agent-kit/database'
import {
  apply,
  type Base,
  base as baseShape,
  type Change,
  isRefusal,
  type KnownPerson,
  readChange,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { knownIn } from './crowd.ts'
import { mostInPart } from './data/tables.ts'
import type { Database } from './store.ts'

export interface Held {
  readonly base: Base
  readonly revision: number
}
/** Changes between two saved snapshots. Opening a base plays at most this many again. */
const snapshotEvery = 50
const openAtOnce = 50

const baseIn = stored(baseShape)
export const changeIn = (row: Readonly<Record<string, unknown>>): Change => readChange(JSON.parse(String(row.content)))

/**
 * The bases used last, all of each, so that it need not be read each time. The database says which revision it has
 * now, so what is kept here is never taken for newer than it is.
 */
export class OpenBases {
  readonly #db: Database
  readonly #closed: (base: string) => void
  readonly #open = new Map<string, Held>()
  constructor(db: Database, closed: (base: string) => void) {
    this.#db = db
    this.#closed = closed
  }
  /**
   * The base as it is now. It is the same object as long as nothing changes, because what is worked out from it is
   * kept by base. `only` says that a base in the trash does not count.
   */
  async read(base: string, sql: Sql, only: 'any' | 'not deleted'): Promise<Held | undefined> {
    const row = await sql.one(
      `SELECT revision, (SELECT json_agg(json_build_object('person', person, 'name', name, 'role', role)
        ORDER BY name, person) FROM crowd WHERE base = b.id) AS people
       FROM bases b WHERE id = $1 ${only === 'any' ? '' : 'AND deleted IS NULL'}`,
      [base],
    )
    if (row === undefined) return undefined
    const known = this.#open.get(base),
      revision = Number(row.revision)
    let held = known ?? (await this.#snapshot(base, sql))
    if (held.revision < revision)
      for (const change of await this.changesAfter(base, held.revision, sql, revision)) {
        const next = apply(held.base, change.puts)
        if (isRefusal(next)) throw new Error(`Change ${change.id} does not fit its base`)
        held = { base: next, revision: change.revision }
      }
    held = withPeople(held, knownIn(row.people))
    // What a transaction reads may never have happened.
    return sql === this.#db ? this.keep(base, held) : held
  }
  async #snapshot(base: string, sql: Sql): Promise<Held> {
    const parts = await sql.all('SELECT revision, bytes FROM snapshots WHERE base = $1 ORDER BY part', [base])
    if (parts[0] === undefined) throw new Error('This base has no snapshot')
    const bytes = Buffer.concat(parts.map(({ bytes }) => bytes as Uint8Array))
    return { base: baseIn(JSON.parse(bytes.toString())), revision: Number(parts[0].revision) }
  }
  /** Keeps the ones used last, and never an older one instead of a newer one. */
  keep(base: string, held: Held): Held {
    const known = this.#open.get(base),
      kept = known !== undefined && known.revision > held.revision ? known : held
    this.#open.delete(base)
    this.#open.set(base, kept)
    for (const [oldest] of this.#open) {
      if (this.#open.size <= openAtOnce) break
      this.close(oldest)
    }
    return kept
  }
  close(base: string): void {
    this.#open.delete(base)
    this.#closed(base)
  }
  async changesAfter(base: string, revision: number, sql: Sql, upTo: number): Promise<readonly Change[]> {
    if (upTo <= revision) return []
    const rows = await sql.all(
      'SELECT content FROM changes WHERE base = $1 AND revision > $2 AND revision <= $3 ORDER BY revision',
      [base, revision, upTo],
    )
    return rows.map(changeIn)
  }
  /** For who has just saved this revision, in the same transaction. */
  async snapshotIfTime(base: string, held: Held, sql: Sql): Promise<void> {
    if (held.revision % snapshotEvery !== 0) return
    await sql.run('DELETE FROM snapshots WHERE base = $1', [base])
    // People are looked up each time, so their names are not saved with the base.
    const { people: _people, ...rest } = held.base,
      bytes = new TextEncoder().encode(JSON.stringify(rest))
    for (let part = 0; part * mostInPart < bytes.length; part++)
      await sql.run('INSERT INTO snapshots VALUES ($1, $2, $3, $4)', [
        ...[base, part, held.revision, bytes.subarray(part * mostInPart, (part + 1) * mostInPart)],
      ])
  }
}
function withPeople(held: Held, known: readonly KnownPerson[]): Held {
  const people = Object.fromEntries(known.map((person) => [person.id, person]))
  return JSON.stringify(held.base.people) === JSON.stringify(people)
    ? held
    : { ...held, base: { ...held.base, people } }
}
