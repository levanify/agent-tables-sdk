import { Database } from '@agent-kit/database/effect'
import { broughtIn, type Change, find, inOrder, type Source, tableFrom } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Context, Effect, Exit, Layer, Schema } from 'effect'
import { isNo, orNo, unlessNo } from '../data/as-values.ts'
import { type Fails, Invalid, type Outage, orRefuse, type Refused, refuse } from '../data/refusals.ts'
import { fromJson } from '../data/stored.ts'
import type { Author } from '../rules/changes.ts'
import { momentOf } from '../rules/moments.ts'
import type { Actor } from '../rules/people.ts'
import { isQuiet } from '../rules/quiet.ts'
import { type Origin, origin, type syncAsked, type syncChanged } from '../rules/sync-input.ts'
import { newId } from '../rules/tokens.ts'
import { type Alarm, makeAlarm } from './alarm.ts'
import { Bases } from './bases.ts'
import { Changes } from './changes.ts'
import { Crowd } from './crowd.ts'
import { Going } from './going.ts'
import { Limits } from './limits.ts'
import { mayPassOn } from './passing-on.ts'
import { type Read, Sources } from './sources.ts'
import { Time } from './time.ts'
import { turnFor } from './turn-for.ts'

/** Changes that come within this time are one update. */
const settles = 2_000,
  /** A busy base is copied at most this often, and less often if that takes long. */
  shortestGap = 5_000,
  /** A view can change without an edit, as with a filter for "today". */
  looksAgain = 60 * 60_000,
  /** So that something that keeps failing cannot take all the time there is. */
  shortestWait = 100,
  mostAtOnce = 4,
  mostInBase = 50,
  /** In a minute, for each base. */
  mostAsks = 30,
  /** How often one sync may set itself off again through others. */
  mostRounds = 3
type Asked = Schema.Struct.Type<typeof syncAsked>
type Changed = Schema.Struct.Type<typeof syncChanged>

const row = Schema.Struct({
  base: Schema.String,
  in_table: Schema.String,
  person: Schema.String,
  source: Schema.String,
  next: Schema.NullOr(Schema.Finite),
  updated: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
})
type Row = typeof row.Type
const rowIn = stored(row),
  originOf = stored(origin)
const originIn = ({ source }: Row): Origin => originOf(fromJson(source))
const keyOf = ({ base, in_table }: Pick<Row, 'base' | 'in_table'>): string => `${base} ${in_table}`
const nextOf = (from: Origin, now: number): number => now + (from.kind === 'csv' ? from.minutes * 60_000 : looksAgain)
const author: Author = { by: 'sync', byName: 'Sync', via: 'sync', session: 'sync' }

export interface SyncShown {
  readonly table: string
  readonly tableName: string
  readonly kind: Source['kind']
  readonly from: string
  readonly keeps: boolean
  readonly minutes?: number
  readonly match?: string
  readonly updated: string | null
  readonly problem: string | null
  readonly setUpBy?: string
}
interface Named {
  readonly id: string
  readonly name: string
}

/**
 * Tables that are filled from elsewhere: from a view of another base here, or from a CSV address. A base only says
 * that and what the source is called. Where exactly it is, which can be a secret, and in whose name it is read
 * are in a table of their own.
 */
export class Syncs extends Context.Service<
  Syncs,
  {
    /** The tables of a base that are filled from elsewhere, and how that goes. */
    readonly list: (actor: Actor, base: string) => Effect.Effect<{ readonly syncs: readonly SyncShown[] }, Fails>
    /** The bases somebody could fill a table from, and with one of them its tables and views. */
    readonly choices: (
      actor: Actor,
      base: string,
      from: string | undefined,
    ) => Effect.Effect<
      | { readonly bases: readonly { readonly id: string; readonly title: string }[] }
      | { readonly tables: readonly (Named & { readonly views: readonly Named[] })[] },
      Fails
    >
    /** Makes a table that is filled from elsewhere, with what is there now. */
    readonly add: (
      actor: Actor,
      base: string,
      asked: Asked,
    ) => Effect.Effect<{ readonly table: string; readonly records: number; readonly revision: number }, Fails>
    /** Changes where from or how, and updates at once. Whoever changes where from is then the one it is read for. */
    readonly change: (
      actor: Actor,
      base: string,
      table: string,
      asked: Changed,
    ) => Effect.Effect<{ readonly updated: string }, Fails>
    readonly updateNow: (
      actor: Actor,
      base: string,
      table: string,
    ) => Effect.Effect<{ readonly updated: string }, Fails>
  }
>()('tables/Syncs') {
  static readonly layer = Layer.effect(
    Syncs,
    Effect.gen(function* () {
      const db = yield* Database,
        bases = yield* Bases,
        changes = yield* Changes,
        going = yield* Going,
        sources = yield* Sources,
        time = yield* Time,
        turn = turnFor(changes, yield* Crowd),
        asks = new Limits(60_000),
        running = new Set<string>(),
        /** The syncs that led to the next run of one, if no person did. */
        trails = new Map<string, readonly string[]>(),
        /** From when a sync may run again. */
        rests = new Map<string, number>(),
        /** The trails of the changes that are being saved right now, by their changeId. */
        saving = new Map<string, readonly string[]>(),
        /** The trail of the last sync into each base. What AI makes of it goes on from there, or the two could go round for ever. */
        brought = new Map<string, readonly string[]>()
      let isClosed = false

      const look: Effect.Effect<void> = Effect.gen(function* () {
        // One that ends while we read is still among what we read.
        const before = new Set(running)
        const due = yield* db.all(
          `SELECT s.* FROM syncs s JOIN bases b ON b.id = s.base
           WHERE s.next <= $1 AND b.deleted IS NULL ORDER BY s.next, s.base, s.in_table LIMIT 100`,
          [yield* time.now],
        )
        for (const one of due.map((one) => rowIn(one)))
          yield* Effect.suspend(() =>
            before.has(keyOf(one)) || running.has(keyOf(one)) || running.size >= mostAtOnce
              ? Effect.void
              : going.start(
                  'A synced table',
                  Effect.andThen(
                    begin(one),
                    Effect.suspend(() => alarm.wait),
                  ),
                ),
          )
      }).pipe(Effect.ignoreCause({ log: 'Error', message: 'Synced tables could not be looked after:' }))
      const next = Effect.gen(function* () {
        const rows = yield* db.all<{ base: string; in_table: string; next: number }>(
          `SELECT s.base, s.in_table, s.next FROM syncs s JOIN bases b ON b.id = s.base
           WHERE s.next IS NOT NULL AND b.deleted IS NULL ORDER BY s.next LIMIT $1`,
          [mostAtOnce + 1],
        )
        return rows.find((one) => !running.has(keyOf(one)))?.next
      })
      const alarm: Alarm = yield* makeAlarm(look, next, shortestWait)

      /** The syncs that read from this base. */
      const readFrom = (base: string) =>
        Effect.map(db.all('SELECT * FROM syncs WHERE source_base = $1', [base]), (rows) =>
          rows.map((one) => rowIn(one)),
        )
      /** Lets these syncs run soon. Those that are to run sooner keep their time. */
      const plan = Effect.fnUntraced(function* (rows: readonly Row[], trail: readonly string[]) {
        if (rows.length === 0) return
        for (const one of rows) {
          const key = keyOf(one),
            next = Math.max((yield* time.now) + settles, rests.get(key) ?? 0)
          // What a person did counts, also when a sync did something at the same time.
          const known = trails.get(key)
          if (known === undefined || known.length > trail.length) trails.set(key, trail)
          yield* db.run(
            'UPDATE syncs SET next = $1 WHERE base = $2 AND in_table = $3 AND (next IS NULL OR next > $1)',
            [next, one.base, one.in_table],
          )
        }
        yield* alarm.wait
      })
      const follow = Effect.fnUntraced(function* (base: string, change: Change) {
        const { puts, via, undoes, changeId } = change,
          byAi = via === 'ai' && isQuiet(change) ? brought.get(base) : undefined,
          trail = via === 'sync' ? saving.get(changeId) : byAi,
          from = yield* readFrom(base)
        // Undo, the trash and an earlier version can bring back a table, or records as they were some time ago.
        const tables = puts.flatMap(({ at }) => {
          const [top, table = '', part] = at.split('/')
          return top === 'tables' && (part === undefined || part === 'source' || undoes !== undefined) ? [table] : []
        })
        const back =
          via === 'sync' || tables.length === 0
            ? []
            : yield* db.all('SELECT * FROM syncs WHERE base = $1 AND in_table = ANY($2)', [base, [...new Set(tables)]])
        return { trail: trail ?? [], from, back: back.map((one) => rowIn(one)) }
      })

      const note = Effect.fnUntraced(function* ({ base, in_table }: Row, problem: Refused | undefined) {
        if (problem === undefined)
          yield* db.run('UPDATE syncs SET updated = $1, problem = NULL WHERE base = $2 AND in_table = $3', [
            ...[momentOf(yield* time.now), base, in_table],
          ])
        else
          yield* db.run('UPDATE syncs SET problem = $1 WHERE base = $2 AND in_table = $3', [
            ...[problem.message, base, in_table],
          ])
        return problem
      })
      const save = Effect.fnUntraced(function* (
        { base, in_table: table }: Row,
        { incoming, name }: Read,
        trail: readonly string[],
        keeps: boolean | undefined,
      ) {
        const changeId = newId(''),
          now = momentOf(yield* time.now)
        saving.set(changeId, trail)
        brought.set(base, trail)
        const change = yield* orNo(
          changes.write(author, base, { changeId, says: `Update from ${name}`.slice(0, 300) }, (held) => {
            const { keeps: kept = false, ...source } = held.base.tables[table]?.source ?? { kind: 'view' as const },
              next = { ...source, name, ...((keeps ?? kept) ? { keeps: true } : {}) }
            return orRefuse(broughtIn(held.base, table, incoming, next, { now, by: author.byName }))
          }),
        ).pipe(Effect.ensuring(Effect.sync(() => saving.delete(changeId))))
        return isNo(change) && change.code !== 'no_change' ? change : undefined
      })
      /** What was refused is a value here, because it is noted, and what was written before it stays. */
      const update = Effect.fnUntraced(function* (
        one: Row,
        trail: readonly string[],
        keeps: boolean | undefined,
      ): Effect.fn.Return<Refused | undefined, Outage> {
        const key = keyOf(one),
          { base, in_table: table } = one,
          from = originIn(one),
          next = nextOf(from, yield* time.now)
        // Before anything is read, so that what changes from now on leads to one more run.
        yield* db.run('UPDATE syncs SET next = $1 WHERE base = $2 AND in_table = $3', [next, base, table])
        const held = yield* orNo(bases.wholeOpen(base))
        if (isNo(held) || held?.base.tables[table]?.source === undefined) {
          // It was deleted or cut off. If it comes back, that sets the next time again.
          yield* db.run('UPDATE syncs SET next = NULL WHERE base = $1 AND in_table = $2 AND next = $3', [
            ...[base, table, next],
          ])
          return yield* orNo(refuse('not_there', 'This table is not filled from elsewhere'))
        }
        if (trail.filter((step) => step === key).length >= mostRounds)
          return yield* note(
            one,
            new Invalid({
              message:
                'This goes round in a circle: what it brings here changes what it is filled from. It stops here until the next change that somebody makes',
            }),
          )
        const read = yield* orNo(sources.read(sources.actor(one.person), base, table, from))
        if (isClosed) return undefined
        return yield* note(one, isNo(read) ? read : yield* save(one, read, [...trail, key], keeps))
      })
      /**
       * Brings one table up to its source, and notes how that went. It counts as running from this call on, so that
       * nothing comes between looking whether it runs and starting it.
       */
      const begin = (one: Row, keeps?: boolean): Effect.Effect<Refused | undefined, Outage> => {
        const key = keyOf(one),
          trail = trails.get(key) ?? [],
          started = performance.now()
        running.add(key)
        trails.delete(key)
        return Effect.gen(function* () {
          const done = yield* Effect.exit(update(one, trail, keeps))
          if (Exit.isSuccess(done)) return done.value
          if (isClosed) return undefined
          yield* Effect.logError(
            `The table ${one.in_table} of base ${one.base} could not be brought up to date:`,
            done.cause,
          )
          return yield* note(one, new Invalid({ message: 'Something went wrong here. It is tried again later' }))
        }).pipe(
          Effect.ensuring(
            Effect.map(time.now, (now) => {
              running.delete(key)
              // The database keeps whole milliseconds.
              const took = Math.ceil((performance.now() - started) * 20)
              rests.set(key, now + Math.min(60_000, Math.max(shortestGap, took)))
            }),
          ),
        )
      }

      changes.watch((base, change) =>
        Effect.map(follow(base, change), ({ trail, from, back }) =>
          from.length + back.length === 0 ? undefined : Effect.andThen(plan(from, trail), plan(back, [])),
        ),
      )
      // Somebody came, left or lost the base, or it was deleted.
      changes.listen((base, { kind }) =>
        kind === 'changed' ? Effect.void : Effect.flatMap(readFrom(base), (rows) => plan(rows, [])),
      )
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          isClosed = true
        }),
      )
      yield* alarm.soon

      const mayAdd = Effect.fnUntraced(function* (actor: Actor, base: string) {
        yield* bases.openAll(actor, base, 'editor', 'you cannot add tables. Ask an owner')
        const row = yield* db.one<{ count: number }>(
          'SELECT count(*) AS count FROM syncs WHERE base = $1 AND next IS NOT NULL',
          [base],
        )
        if (Number(row?.count) >= mostInBase)
          return yield* refuse('too_many', `A base has at most ${mostInBase} tables that are filled from elsewhere`)
      })
      const known = Effect.fnUntraced(function* (actor: Actor, base: string, key: string) {
        const may = yield* bases.openAll(
            ...([actor, base, 'editor', 'you cannot change what fills its tables. Ask an owner'] as const),
          ),
          table = yield* orRefuse(find('table', may.base.tables, key)),
          one = yield* db.one('SELECT * FROM syncs WHERE base = $1 AND in_table = $2', [base, table.id])
        return one === undefined || table.source === undefined
          ? yield* refuse('not_there', `${table.name} is not filled from elsewhere`)
          : rowIn(one)
      })
      const updateNow = Effect.fn('Syncs.updateNow')(function* (
        actor: Actor,
        base: string,
        table: string,
        keeps?: boolean,
      ) {
        const one = yield* known(actor, base, table),
          key = keyOf(one)
        if (!asks.take(yield* time.now, base, mostAsks))
          return yield* refuse('too_many', 'Too many updates at once. Wait a minute')
        const problem = yield* Effect.suspend((): Effect.Effect<Refused | undefined, Fails> => {
          if (running.has(key)) return refuse('too_many', 'It is being updated right now')
          trails.delete(key)
          return begin(one, keeps)
        })
        yield* alarm.wait
        yield* unlessNo(problem)
        return { updated: momentOf(yield* time.now) }
      })

      return Syncs.of({
        list: Effect.fn('Syncs.list')(function* (actor, base) {
          const may = yield* bases.open(actor, base),
            names = new Map((yield* bases.people(base)).map(({ id, name }) => [id, name])),
            rows = (yield* db.all('SELECT * FROM syncs WHERE base = $1', [base])).map((one) => rowIn(one))
          const syncs = inOrder(may.base.tables).flatMap((table): SyncShown[] => {
            if (table.source === undefined) return []
            const one = rows.find(({ in_table }) => in_table === table.id),
              from = one === undefined ? undefined : originIn(one),
              { kind, name, keeps = false } = table.source,
              shown = { table: table.id, tableName: table.name, kind, from: name, keeps }
            // What went wrong can name what somebody does not see, and so can the column.
            if (may.limited)
              return [
                {
                  ...shown,
                  updated: one?.updated ?? null,
                  problem:
                    one === undefined || one.problem !== null
                      ? 'This could not be updated. An owner can see why'
                      : null,
                },
              ]
            // The address of a CSV can have a key in it, so it is not shown again.
            return [
              {
                ...shown,
                ...(from?.kind === 'csv'
                  ? { minutes: from.minutes, ...(from.match === undefined ? {} : { match: from.match }) }
                  : {}),
                updated: one?.updated ?? null,
                problem:
                  one === undefined
                    ? 'Nobody knows any more where this is filled from. Stop it, or make it anew'
                    : one.problem,
                ...(one === undefined ? {} : { setUpBy: names.get(one.person) ?? 'Somebody who has left' }),
              },
            ]
          })
          return { syncs }
        }),
        choices: Effect.fn('Syncs.choices')(function* (actor, base, from) {
          if (from === undefined) {
            const all = yield* bases.list(actor)
            return { bases: all.flatMap(({ id, title }) => (id === base ? [] : [{ id, title }])) }
          }
          const { tables } = (yield* mayPassOn(bases, actor, from, 'viewer')).base
          return {
            tables: inOrder(tables).map(({ id, name, views }) => ({
              id,
              name,
              views: inOrder(views).map(({ id, name }) => ({ id, name })),
            })),
          }
        }),
        add: Effect.fn('Syncs.add')(function* (actor, base, { name, view, csv, keeps }) {
          yield* mayAdd(actor, base)
          if ((view === undefined) === (csv === undefined))
            return yield* refuse('invalid', 'Give either a view or a CSV address')
          if (!asks.take(yield* time.now, base, mostAsks))
            return yield* refuse('too_many', 'Too many at once. Wait a minute')
          const from: Origin =
            view !== undefined
              ? yield* sources.viewAsked(actor, base, view)
              : {
                  kind: 'csv',
                  url: csv?.url ?? '',
                  minutes: csv?.minutes ?? 60,
                  ...(csv?.match === undefined ? {} : { match: csv.match }),
                }
          const read = yield* sources.read(Effect.succeed(actor), base, undefined, from),
            id = `t_${newId('')}`,
            now = yield* time.now,
            by: Author = { by: actor.person.id, byName: actor.shownAs, via: actor.via, session: 'sync' },
            source: Source = { kind: from.kind, name: read.name, ...(keeps === true ? { keeps } : {}) }
          const change = yield* orNo(
            turn(actor, base, ({ write }) =>
              Effect.gen(function* () {
                // Reading takes a while, and a lot can happen meanwhile.
                yield* mayAdd(actor, base)
                // The change is refused before anything of it is saved.
                const made = yield* write(
                  by,
                  { changeId: newId(''), says: `Add ${name}, filled from ${read.name}`.slice(0, 300) },
                  (held) =>
                    orRefuse(
                      tableFrom(held.base, { id, view: `v_${newId('')}`, name }, read.incoming, source, {
                        now: momentOf(now),
                        by: author.byName,
                      }),
                    ),
                )
                yield* db.run('INSERT INTO syncs VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)', [
                  ...[base, id, actor.person.id, JSON.stringify(from), from.kind === 'view' ? from.base : null],
                  ...[nextOf(from, now), momentOf(now)],
                ])
                return made
              }),
            ),
          )
          yield* alarm.wait
          const { revision } = yield* unlessNo(change)
          return { table: id, records: Object.keys(read.incoming.records).length, revision }
        }),
        change: Effect.fn('Syncs.change')(function* (actor, base, table, { view, csv, keeps }) {
          const viewNow = view === undefined ? undefined : yield* orNo(sources.viewAsked(actor, base, view))
          // Every refusal comes before the one thing that is written.
          const one = yield* turn(actor, base, () =>
            Effect.gen(function* () {
              const one = yield* known(actor, base, table),
                old = originIn(one)
              if ((view !== undefined && old.kind !== 'view') || (csv !== undefined && old.kind !== 'csv'))
                return yield* refuse(
                  'invalid',
                  'A view cannot become a CSV address, or the other way round. Add a new table',
                )
              const given = yield* unlessNo(viewNow)
              const from: Origin =
                  given ??
                  (old.kind === 'csv'
                    ? {
                        ...old,
                        ...Object.fromEntries(Object.entries(csv ?? {}).filter(([, part]) => part !== undefined)),
                      }
                    : old),
                person = view !== undefined || csv?.url !== undefined ? actor.person.id : one.person
              yield* db.run(
                'UPDATE syncs SET source = $1, source_base = $2, person = $3 WHERE base = $4 AND in_table = $5',
                [JSON.stringify(from), from.kind === 'view' ? from.base : null, person, base, one.in_table],
              )
              return one
            }),
          )
          return yield* updateNow(actor, base, one.in_table, keeps)
        }),
        updateNow: (actor, base, table) => updateNow(actor, base, table),
      })
    }),
  ).pipe(Layer.provide(Sources.layer))
}
