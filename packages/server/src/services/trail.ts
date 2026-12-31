import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { type Change, goneIn, isAbout, type Put, readChange, touchedIn } from '@agent-tables/engine'
import { Clock, Context, Effect, Layer } from 'effect'
import { fromJson } from '../data/stored.ts'
import { momentOf } from '../rules/moments.ts'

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
/** Reads each change once, for things that were deleted together. */
export interface Reader {
  readonly load: (revisions: Iterable<number>) => Effect.Effect<void, DatabaseError>
  /** One that was loaded. */
  readonly change: (revision: number) => Saved
}
const savedIn = (row: Readonly<Record<string, unknown>>): Saved => fromJson(String(row.content)) as Saved

/**
 * Finds the changes of one record, and what was deleted, without reading the whole history. The changes stay
 * the only record of what happened: this keeps pointers to them, and catches up whenever somebody asks.
 */
export class Trail extends Context.Service<
  Trail,
  {
    /** The changes that say something about a record, newest first, each with only the steps that do. */
    readonly changesOf: (
      base: string,
      revision: number,
      asked: {
        readonly table: string
        readonly record: string
        readonly before?: number | undefined
        readonly limit: number
      },
    ) => Effect.Effect<readonly Change[], DatabaseError>
    /** The places that something was deleted from in the last 30 days, newest first. */
    readonly gone: (base: string, revision: number) => Effect.Effect<readonly Gone[], DatabaseError>
    readonly reader: (base: string) => Reader
  }
>()('tables/Trail') {
  static readonly layer = Layer.effect(
    Trail,
    Effect.gen(function* () {
      const db = yield* Database

      const known = (base: string) =>
        Effect.map(db.one('SELECT revision FROM trails WHERE base = $1', [base]), (row) => Number(row?.revision ?? 0))
      /** Reads some more changes, and gives how far it came. */
      const readOn = Effect.fnUntraced(function* (base: string, from: number, upTo: number) {
        const rows = yield* db.all(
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
        yield* db.run(
          `INSERT INTO touches SELECT $1, id, revision::integer FROM unnest($2::text[], $3::text[]) AS t (id, revision)
           ON CONFLICT DO NOTHING`,
          [base, touches.map(([id]) => id), touches.map(([, revision]) => String(revision))],
        )
        yield* db.run(
          `INSERT INTO gone SELECT $1, place, revision::integer, at
           FROM unnest($2::text[], $3::text[], $4::text[]) AS t (place, revision, at)
           ON CONFLICT (base, place) DO UPDATE SET revision = excluded.revision, at = excluded.at`,
          [
            ...[base, [...gone.keys()]],
            ...[[...gone.values()].map(({ revision }) => String(revision)), [...gone.values()].map(({ at }) => at)],
          ],
        )
        const to = changes.at(-1)?.revision ?? upTo
        yield* db.run(
          'INSERT INTO trails VALUES ($1, $2) ON CONFLICT (base) DO UPDATE SET revision = excluded.revision',
          [base, to],
        )
        return to
      })
      const catchUp = Effect.fnUntraced(function* (base: string, revision: number) {
        if ((yield* known(base)) >= revision) return
        yield* db.transaction(
          Effect.gen(function* () {
            yield* db.lock(`trail:${base}`)
            for (let from = yield* known(base); from < revision; ) from = yield* readOn(base, from, revision)
          }),
        )
      })

      return Trail.of({
        changesOf: Effect.fn('Trail.changesOf')(function* (
          base,
          revision,
          { table, record, before = revision + 1, limit },
        ) {
          yield* catchUp(base, revision)
          const rows = yield* db.all(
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
        }),
        gone: Effect.fn('Trail.gone')(function* (base, revision) {
          yield* catchUp(base, revision)
          const rows = yield* db.all(
            'SELECT place, revision, at FROM gone WHERE base = $1 AND at > $2 ORDER BY revision DESC, place',
            [base, momentOf((yield* Clock.currentTimeMillis) - trashKeeps)],
          )
          return rows.map((row) => ({ place: String(row.place), revision: Number(row.revision), at: String(row.at) }))
        }),
        reader: (base) => {
          const read = new Map<number, Saved>()
          return {
            load: Effect.fnUntraced(function* (revisions: Iterable<number>) {
              const wanted = [...new Set(revisions)].filter((one) => !read.has(one)).map(String)
              if (wanted.length === 0) return
              for (const row of yield* db.all(
                'SELECT revision, content FROM changes WHERE base = $1 AND revision = ANY($2::text[]::integer[])',
                [base, wanted],
              ))
                read.set(Number(row.revision), savedIn(row))
            }),
            change: (revision) => {
              const change = read.get(revision)
              if (change === undefined) throw new Error(`Change ${revision} of this base is not there`)
              return change
            },
          }
        },
      })
    }),
  )
}
