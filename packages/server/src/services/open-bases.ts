import { Database, type DatabaseError } from '@agent-kit/database/effect'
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
import { Context, Effect, Layer } from 'effect'
import { fromJson } from '../data/stored.ts'
import { mostInPart } from '../data/tables.ts'
import { knownIn } from './crowd.ts'

export interface Held {
  readonly base: Base
  readonly revision: number
}
/** Changes between two saved snapshots. Opening a base plays at most this many again. */
const snapshotEvery = 50
const openAtOnce = 50

const baseIn = stored(baseShape)
export const changeIn = (row: Readonly<Record<string, unknown>>): Change => readChange(fromJson(String(row.content)))

/**
 * The bases used last, all of each, so that it need not be read each time. The database says which revision it has
 * now, so what is kept here is never taken for newer than it is.
 */
export class OpenBases extends Context.Service<
  OpenBases,
  {
    /**
     * The base as it is now. It is the same object as long as nothing changes, because what is worked out from it is
     * kept by base. `only` says that a base in the trash does not count.
     */
    readonly read: (base: string, only: 'any' | 'not deleted') => Effect.Effect<Held | undefined, DatabaseError>
    /** Keeps the ones used last, and never an older one instead of a newer one. */
    readonly keep: (base: string, held: Held) => Held
    readonly close: (base: string) => void
    /** Hears of each base that is no longer kept. */
    readonly onClose: (closed: (base: string) => void) => void
    readonly changesAfter: (
      base: string,
      revision: number,
      upTo: number,
    ) => Effect.Effect<readonly Change[], DatabaseError>
    /** For who has just saved this revision, in the same transaction. */
    readonly snapshotIfTime: (base: string, held: Held) => Effect.Effect<void, DatabaseError>
  }
>()('tables/OpenBases') {
  static readonly layer = Layer.effect(
    OpenBases,
    Effect.gen(function* () {
      const db = yield* Database,
        open = new Map<string, Held>(),
        listeners: ((base: string) => void)[] = []

      const close = (base: string): void => {
        open.delete(base)
        for (const closed of listeners) closed(base)
      }
      const keep = (base: string, held: Held): Held => {
        const known = open.get(base),
          kept = known !== undefined && known.revision > held.revision ? known : held
        open.delete(base)
        open.set(base, kept)
        for (const [oldest] of open) {
          if (open.size <= openAtOnce) break
          close(oldest)
        }
        return kept
      }
      const changesAfter = Effect.fnUntraced(function* (base: string, revision: number, upTo: number) {
        if (upTo <= revision) return []
        const rows = yield* db.all(
          'SELECT content FROM changes WHERE base = $1 AND revision > $2 AND revision <= $3 ORDER BY revision',
          [base, revision, upTo],
        )
        return rows.map(changeIn)
      })
      const snapshot = Effect.fnUntraced(function* (base: string) {
        const parts = yield* db.all('SELECT revision, bytes FROM snapshots WHERE base = $1 ORDER BY part', [base])
        if (parts[0] === undefined) return yield* Effect.die(new Error('This base has no snapshot'))
        const bytes = Buffer.concat(parts.map(({ bytes }) => bytes as Uint8Array))
        return { base: baseIn(fromJson(bytes.toString())), revision: Number(parts[0].revision) }
      })

      return OpenBases.of({
        keep,
        close,
        changesAfter,
        onClose: (closed) => void listeners.push(closed),
        read: Effect.fnUntraced(function* (base, only) {
          const row = yield* db.one(
            `SELECT revision, (SELECT json_agg(json_build_object('person', person, 'name', name, 'role', role)
              ORDER BY name, person) FROM crowd WHERE base = b.id) AS people
             FROM bases b WHERE id = $1 ${only === 'any' ? '' : 'AND deleted IS NULL'}`,
            [base],
          )
          if (row === undefined) return undefined
          const known = open.get(base),
            revision = Number(row.revision)
          let held = known ?? (yield* snapshot(base))
          if (held.revision < revision)
            for (const change of yield* changesAfter(base, held.revision, revision)) {
              const next = apply(held.base, change.puts)
              if (isRefusal(next)) return yield* Effect.die(new Error(`Change ${change.id} does not fit its base`))
              held = { base: next, revision: change.revision }
            }
          held = withPeople(held, knownIn(row.people))
          // What a transaction reads may never have happened.
          return (yield* db.isInside) ? held : keep(base, held)
        }),
        snapshotIfTime: Effect.fnUntraced(function* (base, held) {
          if (held.revision % snapshotEvery !== 0) return
          yield* db.run('DELETE FROM snapshots WHERE base = $1', [base])
          // People are looked up each time, so their names are not saved with the base.
          const { people: _people, ...rest } = held.base,
            bytes = new TextEncoder().encode(JSON.stringify(rest))
          for (let part = 0; part * mostInPart < bytes.length; part++)
            yield* db.run('INSERT INTO snapshots VALUES ($1, $2, $3, $4)', [
              ...[base, part, held.revision, bytes.subarray(part * mostInPart, (part + 1) * mostInPart)],
            ])
        }),
      })
    }),
  )
}
function withPeople(held: Held, known: readonly KnownPerson[]): Held {
  const people = Object.fromEntries(known.map((person) => [person.id, person]))
  return JSON.stringify(held.base.people) === JSON.stringify(people)
    ? held
    : { ...held, base: { ...held.base, people } }
}
