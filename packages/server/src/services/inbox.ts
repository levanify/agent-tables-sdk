import { People } from '@agent-access/client/effect'
import { Database } from '@agent-kit/database/effect'
import { makeLanes } from '@agent-kit/product/effect'
import {
  type Base,
  type Change,
  commentWords,
  find,
  type InboxItem,
  type InboxSettings,
  type Inbox as InboxShown,
  inboxKind,
  type LiveEvent,
  type MakerNames,
  makerNames,
  mentionsIn,
  nameOf,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Context, Deferred, Effect, Exit, Layer, Schema } from 'effect'
import { orNothing } from '../data/as-values.ts'
import { type Fails, type Outage, orRefuse, refuse } from '../data/refusals.ts'
import type { Mail } from '../mail.ts'
import { messageOf } from '../rules/inbox-mail.ts'
import { momentOf } from '../rules/moments.ts'
import { type News, newsFor, placesIn, toldIn } from '../rules/news.ts'
import { type Actor, mayOnlyRead, personOf } from '../rules/people.ts'
import { newId } from '../rules/tokens.ts'
import { type Alarm, makeAlarm } from './alarm.ts'
import { Bases } from './bases.ts'
import { Changes } from './changes.ts'
import { Crowd } from './crowd.ts'
import { Going } from './going.ts'
import { Time } from './time.ts'
import { Watches } from './watches.ts'

const minute = 60_000
/** Changes of one record that are no further apart than this become one line. */
const together = 10 * minute
/** Mail waits until nothing has happened for this long, but no longer than that in all. */
const quiet = 5 * minute,
  longest = 30 * minute
const mostMails = 3
/** What a person has beyond this is forgotten, the oldest first. */
const mostKept = 500
const mostInMail = 50

const texts = Schema.fromJsonString(Schema.Array(Schema.String))
const kept = Schema.Struct({
  id: Schema.String,
  base: Schema.String,
  kind: inboxKind,
  tbl: Schema.String,
  record: Schema.String,
  comment: Schema.NullOr(Schema.String),
  who: texts,
  fields: texts,
  more: Schema.Finite,
  at: Schema.Finite,
  read: Schema.Boolean,
})
type Kept = typeof kept.Type
const keptIn = stored(kept),
  namesIn = stored(Schema.Struct({ who: texts, fields: texts })),
  kindsIn = stored(Schema.fromJsonString(Schema.Array(inboxKind)))
type Row = Readonly<Record<string, unknown>>
interface Shown {
  readonly now: Base
  readonly title: string
  readonly names: MakerNames | undefined
}
/** Hears what somebody is told, in all bases that they have open, or in this one. */
export type InboxListener = (person: string, event: LiveEvent, base?: string) => Effect.Effect<void, Fails>
/** What to show, and how much of it. */
export interface InboxAsked {
  readonly after?: number | undefined
  readonly limit?: number | undefined
  readonly unread?: boolean | undefined
}
class MailNotSent extends Schema.TaggedError<MailNotSent, { readonly brand: unique symbol }>()('MailNotSent', {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return 'The mail server did not take it'
  }
}
const joined = (some: readonly string[], more: readonly string[]) => JSON.stringify([...new Set([...some, ...more])])

/**
 * What people are told about records, and the records they watch. A line keeps only IDs. Names and texts are looked
 * up each time it is shown, together with whether the person may still see the record.
 */
export class Inbox extends Context.Service<
  Inbox,
  {
    readonly sendsMail: boolean
    readonly listen: (listener: InboxListener) => void
    /** Newest first. Lines about what the person can no longer see, or what is gone, are left out. */
    readonly list: (actor: Actor, asked?: InboxAsked) => Effect.Effect<InboxShown, Outage>
    /** Marks these as read, or all of them. */
    readonly read: (person: string, ids?: readonly string[]) => Effect.Effect<void, Fails>
    readonly settings: (person: string) => Effect.Effect<InboxSettings, Outage>
    readonly change: (person: string, settings: InboxSettings) => Effect.Effect<void, Outage>
    /** The records that the person watches and sees. */
    readonly watched: (actor: Actor, base: string) => Effect.Effect<readonly string[], Outage>
    readonly watch: (
      actor: Actor,
      base: string,
      asked: { readonly table: string; readonly record: string; readonly on: boolean },
    ) => Effect.Effect<{ readonly watching: boolean }, Fails>
  }
>()('tables/Inbox') {
  static readonly layer = ({ origin, mail }: { readonly origin: string; readonly mail?: Mail | undefined }) =>
    Layer.effect(
      Inbox,
      Effect.gen(function* () {
        const db = yield* Database,
          bases = yield* Bases,
          changes = yield* Changes,
          crowd = yield* Crowd,
          elsewhere = yield* People,
          going = yield* Going,
          time = yield* Time,
          watches = yield* Watches,
          listeners = new Set<InboxListener>(),
          failed = new Map<string, { readonly times: number; readonly next: number }>(),
          // What is still to be told about each base, in the order in which it happened.
          hearing = makeLanes<string>(),
          waiting = new Map<string, number>()
        let isClosed = false

        const tell = Effect.fnUntraced(function* (person: string, event: LiveEvent, base?: string) {
          for (const listener of listeners) yield* listener(person, event, base)
        })
        const settingsOf = (people: readonly string[]) =>
          Effect.map(
            db.all<{ person: string; off: string; email: boolean }>(
              'SELECT person, off, email FROM notification_settings WHERE person = ANY($1)',
              [[...people]],
            ),
            (rows) => {
              const known = new Map(rows.map(({ person, off, email }) => [person, { off: kindsIn(off), email }]))
              return (person: string): InboxSettings => known.get(person) ?? { off: [], email: true }
            },
          )
        const settings = (person: string) => Effect.map(settingsOf([person]), (of) => of(person))

        const watchedIn = ({ tables }: Base, person: string, base: string) =>
          Effect.map(watches.of(person, base), (places) =>
            places.filter((place) => {
              const [table = '', record = ''] = place.split('/')
              return tables[table]?.records[record] !== undefined
            }),
          )
        const tellWatched = Effect.fnUntraced(function* (person: string, base: string) {
          const seen = (yield* bases.seen(base, [person])).get(person)
          if (seen !== undefined)
            yield* tell(person, { kind: 'watching', records: [...(yield* watchedIn(seen.base, person, base))] }, base)
        })

        /** Who has mail waiting, and when it goes. */
        const due = Effect.map(
          db.all<{ person: string; since: number; at: number }>(
            `SELECT person, min(since) AS since, max(at) AS at FROM notifications WHERE mail = 'waits' AND NOT read
             GROUP BY person`,
          ),
          (rows) =>
            rows.map(({ person, since, at }) => ({
              person,
              at: Math.max(Math.min(Number(at) + quiet, Number(since) + longest), failed.get(person)?.next ?? 0),
            })),
        )
        const look: Effect.Effect<void> = Effect.gen(function* () {
          const now = yield* time.now
          for (const { person, at } of yield* due) {
            if (at > now) continue
            // Marked as sent first, so that a server that stops in between never sends them twice.
            const rows = yield* db.all<Row>(
              "UPDATE notifications SET mail = 'sent' WHERE person = $1 AND mail = 'waits' AND NOT read RETURNING *",
              [person],
            )
            yield* going.start('Mail about notifications', send(person, rows))
          }
        }).pipe(Effect.ignoreCause({ log: 'Error', message: 'Mail about notifications could not be sent:' }))
        const alarm: Alarm = yield* makeAlarm(
          look,
          Effect.map(due, (all) => Math.min(...all.map(({ at }) => at))),
        )

        const keep = Effect.fnUntraced(function* (
          base: string,
          { person, kind, table, record, comment, fields, more }: News,
          byName: string,
          email: boolean,
        ) {
          const now = yield* time.now
          const last =
            comment !== undefined
              ? undefined
              : yield* db.one<{ id: string; who: string; fields: string; more: number }>(
                  `SELECT id, who, fields, more FROM notifications WHERE person = $1 AND base = $2 AND kind = $3
                   AND tbl = $4 AND record = $5 AND NOT read AND mail <> 'sent' AND at > $6
                   ORDER BY at DESC, nr DESC LIMIT 1 FOR UPDATE`,
                  [person, base, kind, table, record, now - together],
                )
          if (last !== undefined) {
            const { who, fields: before } = namesIn(last)
            yield* db.run('UPDATE notifications SET who = $1, fields = $2, more = $3, at = $4 WHERE id = $5', [
              ...[joined(who, [byName]), joined(before, fields), Math.max(more, last.more), now, last.id],
            ])
            return
          }
          yield* db.run(
            'INSERT INTO notifications VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, false, $12)',
            [
              ...[newId('i_'), person, base, kind, table, record, comment ?? null],
              ...[joined([byName], []), joined(fields, []), more, now, email && mail !== undefined ? 'waits' : 'no'],
            ],
          )
        })
        const hear = Effect.fnUntraced(function* (base: string, change: Change, before: Base, after: Base) {
          const told = toldIn(before, after, change)
          if (change.via === 'web')
            for (const { table, record, by } of told.comments)
              if (yield* watches.start(by, base, table, record)) yield* tellWatched(by, base)
          const around = yield* watches.around(base, placesIn(told)),
            asked = new Set<string>()
          // Once for whom it could be about, and once more with what they want and see.
          newsFor(
            ...([after, change, told, around] as const),
            () => true,
            (person) => {
              asked.add(person)
              return true
            },
          )
          if (asked.size === 0) return
          const settings = yield* settingsOf([...asked]),
            seen = yield* bases.seen(base, [...asked])
          const wants = (person: string, kind: InboxItem['kind']) => !settings(person).off.includes(kind)
          const news = newsFor(after, change, told, around, wants, (person, table, record, field) => {
            const at = seen.get(person)?.base.tables[table]
            return at?.records[record] !== undefined && (field === undefined || at.fields[field] !== undefined)
          })
          if (news.length === 0) return
          yield* db.transaction(
            Effect.gen(function* () {
              for (const one of news) yield* keep(base, one, change.byName, settings(one.person).email)
            }),
          )
          for (const person of new Set(news.map((one) => one.person))) {
            yield* db.run(
              `DELETE FROM notifications WHERE person = $1 AND id IN
               (SELECT id FROM notifications WHERE person = $1 ORDER BY at DESC, nr DESC OFFSET $2)`,
              [person, mostKept],
            )
            yield* tell(person, { kind: 'inbox' })
          }
          if (mail !== undefined) yield* alarm.wait
        })
        /** Tells about a change when all changes before it are told. */
        const hearInTurn = (base: string, work: Effect.Effect<void, Fails>) =>
          Effect.suspend(() => {
            waiting.set(base, (waiting.get(base) ?? 0) + 1)
            return Effect.ensuring(
              hearing.in(base, work),
              Effect.sync(() => {
                const left = (waiting.get(base) ?? 1) - 1
                if (left === 0) waiting.delete(base)
                else waiting.set(base, left)
              }),
            )
          })
        changes.watch((base, change, before, after) =>
          Effect.succeed(
            Effect.gen(function* () {
              if (isClosed) return
              // A form or a workflow can change a base that nobody has opened for a while. Asking about it can take long.
              const mayWait = !waiting.has(base) && (yield* crowd.isFresh(base)),
                over = yield* Deferred.make<void>()
              const told = hearInTurn(
                base,
                Effect.gen(function* () {
                  if (!mayWait) yield* crowd.load(base)
                  yield* hear(base, change, before, after)
                }),
              )
              // The change is saved. Telling about it must not make it look as if it had failed.
              yield* going.start(
                'Telling people about a change',
                Effect.ensuring(told, Deferred.succeed(over, undefined)),
              )
              if (mayWait) yield* Deferred.await(over)
            }),
          ),
        )

        /** A base as this person sees it now, with what they read instead of the names of hidden forms and workflows. */
        const shown = (actor: Actor, base: string) =>
          orNothing(
            Effect.gen(function* () {
              const seen = yield* bases.open(actor, base)
              return {
                now: seen.base,
                title: yield* bases.title(base),
                names: seen.limited ? makerNames((yield* bases.whole(base)).base, seen.base) : undefined,
              } satisfies Shown
            }),
          )
        /** Reads each base once for all lines of one answer. */
        const shower = (actor: Actor) => {
          const known = new Map<string, Shown | undefined>()
          return Effect.fnUntraced(function* (row: Kept) {
            const { base } = row
            if (!known.has(base)) known.set(base, yield* shown(actor, base))
            const at = known.get(base)
            return at === undefined ? undefined : itemOf(row, at, actor.person.id)
          })
        }
        const mailAbout = Effect.fnUntraced(function* (person: string, rows: readonly Kept[]) {
          const identity = yield* elsewhere.identity(person)
          if (identity === null || isClosed || !(yield* settings(person)).email) return
          const show = shower(personOf(identity)),
            items: InboxItem[] = [],
            { email } = identity.person
          for (const row of rows) {
            const item = yield* show(row)
            if (item !== undefined) items.push(item)
          }
          if (items.length === 0 || email === '' || mail === undefined) return
          yield* Effect.tryPromise({
            try: () => mail({ to: email, ...messageOf(items.slice(0, mostInMail), items.length, origin) }),
            catch: (cause) => new MailNotSent({ cause }),
          })
          failed.delete(person)
        })
        const send = Effect.fnUntraced(function* (
          person: string,
          sent: readonly Row[],
        ): Effect.fn.Return<void, Outage> {
          const rows = sent
            .toSorted((one, other) => Number(other.at) - Number(one.at) || Number(other.nr) - Number(one.nr))
            .map((row) => keptIn(row))
          const done = yield* Effect.exit(mailAbout(person, rows))
          if (Exit.isSuccess(done) || isClosed) return
          const times = (failed.get(person)?.times ?? 0) + 1
          if (times < mostMails) {
            failed.set(person, { times, next: (yield* time.now) + quiet * 2 ** times })
            yield* db.run("UPDATE notifications SET mail = 'waits' WHERE id = ANY($1)", [rows.map(({ id }) => id)])
            yield* alarm.wait
          } else failed.delete(person)
          yield* Effect.logError(`Mail about notifications failed ${times} times:`, done.cause)
        })

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            isClosed = true
          }),
        )
        // Mail that still waits from before the server stopped.
        if (mail !== undefined) yield* alarm.soon

        return Inbox.of({
          sendsMail: mail !== undefined,
          listen: (listener) => void listeners.add(listener),
          settings,
          list: Effect.fn('Inbox.list')(function* (actor, { after = 0, limit = 30, unread = false } = {}) {
            const show = shower(actor),
              items: InboxItem[] = [],
              rows = yield* db.all('SELECT * FROM notifications WHERE person = $1 ORDER BY at DESC, nr DESC', [
                actor.person.id,
              ])
            let count = 0,
              seen = 0,
              hasMore = false
            for (const row of rows.map((row) => keptIn(row))) {
              if (row.read && (unread || hasMore)) continue
              const item = yield* show(row)
              if (item === undefined) continue
              if (!item.read) count++
              if (seen++ < after) continue
              if (items.length < limit) items.push(item)
              else hasMore = true
            }
            return { unread: count, items, ...(hasMore ? { next: after + limit } : {}) }
          }),
          read: Effect.fn('Inbox.read')(function* (person, ids) {
            const count =
              ids === undefined
                ? yield* db.run('UPDATE notifications SET read = true WHERE person = $1 AND NOT read', [person])
                : yield* db.run(
                    'UPDATE notifications SET read = true WHERE person = $1 AND NOT read AND id = ANY($2)',
                    [person, [...ids]],
                  )
            if (count > 0) yield* tell(person, { kind: 'inbox' })
          }),
          change: Effect.fn('Inbox.change')(function* (person, { off, email }) {
            yield* db.run(
              `INSERT INTO notification_settings VALUES ($1, $2, $3)
               ON CONFLICT (person) DO UPDATE SET off = excluded.off, email = excluded.email`,
              [person, JSON.stringify([...new Set(off)]), email],
            )
            if (!email)
              yield* db.run("UPDATE notifications SET mail = 'no' WHERE person = $1 AND mail = 'waits'", [person])
          }),
          watched: Effect.fn('Inbox.watched')(function* (actor, base) {
            const open = yield* orNothing(bases.open(actor, base))
            return open === undefined ? [] : yield* watchedIn(open.base, actor.person.id, base)
          }),
          watch: Effect.fn('Inbox.watch')(function* (
            actor,
            base,
            { table: name, record, on },
          ): Effect.fn.Return<{ readonly watching: boolean }, Fails> {
            const open = yield* bases.open(actor, base)
            if (!actor.mayEdit) return yield* refuse('not_allowed', mayOnlyRead)
            const table = yield* orRefuse(find('table', open.base.tables, name))
            if (table.records[record] === undefined)
              return yield* refuse('not_there', `There is no record ${record} in ${table.name}`)
            yield* watches.set(actor.person.id, base, table.id, record, on)
            yield* tellWatched(actor.person.id, base)
            return { watching: on }
          }),
        })
      }),
    ).pipe(Layer.provide(Watches.layer))
}
/** One line as this person sees it now, or nothing if it is not theirs to see any more, or no longer so. */
function itemOf(
  { base, kind, tbl, record: first, comment: id, fields, who, ...row }: Kept,
  { now, title, names }: Shown,
  person: string,
): InboxItem | undefined {
  // A line is only made of what the person sees now.
  if (now.tables[tbl]?.records[first] === undefined) return undefined
  const comment = id === null ? undefined : now.comments[id]
  if (id !== null && comment === undefined) return undefined
  if (kind === 'mention' && !mentionsIn(comment?.text ?? '').includes(person)) return undefined
  // Merging records moves their comments.
  const record = comment?.record ?? first,
    table = now.tables[tbl],
    values = table?.records[record]?.values
  if (table === undefined || values === undefined) return undefined
  const named = fields.flatMap((field) => {
    const value = values[field],
      isStill = kind !== 'assigned' || (Array.isArray(value) && (value as readonly string[]).includes(person))
    return isStill ? (table.fields[field]?.name ?? []) : []
  })
  if (id === null && named.length === 0) return undefined
  return {
    id: row.id,
    kind,
    at: momentOf(row.at),
    read: row.read,
    who: [...new Set(who.map((name) => names?.of(name) ?? name))],
    base,
    title,
    table: tbl,
    tableName: table.name,
    record,
    recordName: nameOf(now, table, record),
    fields: named,
    ...(comment === undefined ? {} : { text: commentWords(comment, now) }),
    more: row.more,
  }
}
