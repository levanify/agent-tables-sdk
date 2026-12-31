import type { People } from '@agent-access/client'
import type { Sql } from '@agent-kit/database'
import {
  type Base,
  type Change,
  commentWords,
  find,
  type InboxItem,
  type InboxSettings,
  type Inbox as InboxShown,
  inboxKind,
  isRefusal,
  type LiveEvent,
  type MakerNames,
  makerNames,
  mentionsIn,
  nameOf,
  type Refusal,
  refuse,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { Alarm } from './alarm.ts'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Crowd } from './crowd.ts'
import type { Going } from './going.ts'
import { messageOf } from './inbox-mail.ts'
import type { Mail } from './mail.ts'
import { type News, newsFor, placesIn, toldIn } from './news.ts'
import { type Actor, mayOnlyRead, personOf } from './people.ts'
import { newId } from './rules/tokens.ts'
import type { Database } from './store.ts'
import { Queue } from './turns.ts'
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
interface Shown {
  readonly now: Base
  readonly title: string
  readonly names: MakerNames | undefined
}
type Listener = (person: string, event: LiveEvent, base?: string) => Promise<void>
const joined = (some: readonly string[], more: readonly string[]) => JSON.stringify([...new Set([...some, ...more])])

/**
 * What people are told about records, and the records they watch. A line keeps only IDs. Names and texts are looked
 * up each time it is shown, together with whether the person may still see the record.
 */
export class Inbox {
  readonly #db: Database
  readonly #bases: Bases
  readonly #people: People
  readonly #clock: Clock
  readonly #origin: string
  readonly #mail: Mail | undefined
  readonly #watches: Watches
  readonly #listeners = new Set<Listener>()
  readonly #failed = new Map<string, { readonly times: number; readonly next: number }>()
  /** What is still to be told about each base, in the order in which it happened. */
  readonly #hearing = new Queue()
  readonly #going: Going
  readonly #alarm: Alarm
  #isClosed = false
  constructor(
    {
      db,
      bases,
      crowd,
      people,
      clock,
      going,
    }: {
      readonly db: Database
      readonly bases: Bases
      readonly crowd: Crowd
      readonly people: People
      readonly clock: Clock
      readonly going: Going
    },
    origin: string,
    mail?: Mail,
  ) {
    this.#db = db
    this.#bases = bases
    this.#people = people
    this.#clock = clock
    this.#origin = origin
    this.#mail = mail
    this.#going = going
    this.#watches = new Watches(db)
    this.#alarm = new Alarm(
      { clock, going },
      () => this.#look(),
      async () => Math.min(...(await this.#due()).map(({ at }) => at)),
    )
    bases.watch(async (_sql, base, change, before, after) => async () => {
      if (this.#isClosed) return
      // A form or a workflow can change a base that nobody has opened for a while. Asking about it can take long.
      const mayWait = !this.#hearing.isBusy(base) && (await crowd.isFresh(base))
      const told = this.#hearing.add(base, async () => {
        if (!mayWait) await crowd.load(base)
        await this.#hear(base, change, before, after)
      })
      // The change is saved. Telling about it must not make it look as if it had failed.
      going.start('Telling people about a change', told)
      if (mayWait) await told.catch(() => undefined)
    })
    // Mail that still waits from before the server stopped.
    if (mail !== undefined) this.#alarm.soon()
  }
  close(): void {
    this.#isClosed = true
    this.#alarm.close()
  }
  readonly listen = (listener: Listener): void => {
    this.#listeners.add(listener)
  }
  async #tell(person: string, event: LiveEvent, base?: string): Promise<void> {
    for (const listener of this.#listeners) await listener(person, event, base)
  }
  get sendsMail(): boolean {
    return this.#mail !== undefined
  }

  async #hear(base: string, change: Change, before: Base, after: Base): Promise<void> {
    const told = toldIn(before, after, change)
    if (change.via === 'web')
      for (const { table, record, by } of told.comments)
        if (await this.#watches.start(by, base, table, record)) await this.#tellWatched(by, base)
    const around = await this.#watches.around(base, placesIn(told)),
      asked = new Set<string>()
    // Once for whom it could be about, and once more with what they want and see.
    newsFor(after, change, told, around, always, (person) => {
      asked.add(person)
      return true
    })
    if (asked.size === 0) return
    const settings = await this.#settingsOf([...asked]),
      seen = await this.#bases.seen(base, [...asked])
    const wants = (person: string, kind: InboxItem['kind']) => settings(person).off.includes(kind) === false
    const news = newsFor(after, change, told, around, wants, (person, table, record, field) => {
      const at = seen.get(person)?.base.tables[table]
      return at?.records[record] !== undefined && (field === undefined || at.fields[field] !== undefined)
    })
    if (news.length === 0) return
    await this.#db.transaction(async (sql) => {
      for (const one of news) await this.#keep(sql, base, one, change.byName, settings(one.person).email)
    })
    for (const person of new Set(news.map((one) => one.person))) {
      await this.#db.run(
        `DELETE FROM notifications WHERE person = $1 AND id IN
         (SELECT id FROM notifications WHERE person = $1 ORDER BY at DESC, nr DESC OFFSET $2)`,
        [person, mostKept],
      )
      await this.#tell(person, { kind: 'inbox' })
    }
    if (this.#mail !== undefined) await this.#alarm.wait()
  }
  async #keep(
    sql: Sql,
    base: string,
    { person, kind, table, record, comment, fields, more }: News,
    byName: string,
    email: boolean,
  ): Promise<void> {
    const now = this.#clock.now()
    const last =
      comment !== undefined
        ? undefined
        : await sql.one(
            `SELECT id, who, fields, more FROM notifications WHERE person = $1 AND base = $2 AND kind = $3 AND tbl = $4
             AND record = $5 AND NOT read AND mail <> 'sent' AND at > $6 ORDER BY at DESC, nr DESC LIMIT 1 FOR UPDATE`,
            [person, base, kind, table, record, now - together],
          )
    if (last !== undefined) {
      const { who, fields: before } = namesIn(last)
      await sql.run('UPDATE notifications SET who = $1, fields = $2, more = $3, at = $4 WHERE id = $5', [
        ...[joined(who, [byName]), joined(before, fields), Math.max(more, Number(last.more)), now, String(last.id)],
      ])
      return
    }
    await sql.run('INSERT INTO notifications VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, false, $12)', [
      ...[newId('i_'), person, base, kind, table, record, comment ?? null, joined([byName], []), joined(fields, [])],
      ...[more, now, email && this.#mail !== undefined ? 'waits' : 'no'],
    ])
  }

  /** Newest first. Lines about what the person can no longer see, or what is gone, are left out. */
  async list(actor: Actor, { after = 0, limit = 30, unread = false } = {}): Promise<InboxShown> {
    const show = this.#shower(actor),
      items: InboxItem[] = []
    let count = 0,
      seen = 0,
      hasMore = false
    for (const row of await this.#rows(actor.person.id)) {
      if (row.read && (unread || hasMore)) continue
      const item = await show(row)
      if (item === undefined) continue
      if (!item.read) count++
      if (seen++ < after) continue
      if (items.length < limit) items.push(item)
      else hasMore = true
    }
    return { unread: count, items, ...(hasMore ? { next: after + limit } : {}) }
  }
  async #rows(person: string): Promise<readonly Kept[]> {
    const rows = await this.#db.all('SELECT * FROM notifications WHERE person = $1 ORDER BY at DESC, nr DESC', [person])
    return rows.map((row) => keptIn(row))
  }
  /** A base as this person sees it now, with what they read instead of the names of hidden forms and workflows. */
  async #shown(actor: Actor, base: string): Promise<Shown | undefined> {
    const seen = await this.#bases.open(actor, base)
    if (isRefusal(seen)) return undefined
    return {
      now: seen.base,
      title: await this.#bases.title(base),
      names: seen.limited ? makerNames((await this.#bases.whole(base)).base, seen.base) : undefined,
    }
  }
  /** Reads each base once for all lines of one answer. */
  #shower(actor: Actor): (row: Kept) => Promise<InboxItem | undefined> {
    const bases = new Map<string, Shown | undefined>(),
      person = actor.person.id
    return async ({ base, kind, tbl, record: first, comment: id, fields, who, ...row }) => {
      if (!bases.has(base)) bases.set(base, await this.#shown(actor, base))
      const shown = bases.get(base)
      // A line is only made of what the person sees now.
      if (shown?.now.tables[tbl]?.records[first] === undefined) return undefined
      const { now, title, names } = shown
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
        at: new Date(row.at).toISOString(),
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
  }
  /** Marks these as read, or all of them. */
  async read(person: string, ids?: readonly string[]): Promise<void> {
    const count =
      ids === undefined
        ? await this.#db.run('UPDATE notifications SET read = true WHERE person = $1 AND NOT read', [person])
        : await this.#db.run('UPDATE notifications SET read = true WHERE person = $1 AND NOT read AND id = ANY($2)', [
            ...[person, [...ids]],
          ])
    if (count > 0) await this.#tell(person, { kind: 'inbox' })
  }

  async settings(person: string): Promise<InboxSettings> {
    return (await this.#settingsOf([person]))(person)
  }
  async #settingsOf(people: readonly string[]): Promise<(person: string) => InboxSettings> {
    const rows = await this.#db.all('SELECT person, off, email FROM notification_settings WHERE person = ANY($1)', [
      [...people],
    ])
    const known = new Map(
      rows.map(({ person, off, email }) => [String(person), { off: kindsIn(off), email: email === true }]),
    )
    return (person) => known.get(person) ?? { off: [], email: true }
  }
  async change(person: string, { off, email }: InboxSettings): Promise<void> {
    await this.#db.run(
      `INSERT INTO notification_settings VALUES ($1, $2, $3)
       ON CONFLICT (person) DO UPDATE SET off = excluded.off, email = excluded.email`,
      [person, JSON.stringify([...new Set(off)]), email],
    )
    if (!email)
      await this.#db.run("UPDATE notifications SET mail = 'no' WHERE person = $1 AND mail = 'waits'", [person])
  }

  /** The records that the person watches and sees. */
  async watched(actor: Actor, base: string): Promise<readonly string[]> {
    const open = await this.#bases.open(actor, base)
    return isRefusal(open) ? [] : this.#watchedIn(open.base, actor.person.id, base)
  }
  async #watchedIn({ tables }: Base, person: string, base: string): Promise<readonly string[]> {
    return (await this.#watches.of(person, base)).filter((place) => {
      const [table = '', record = ''] = place.split('/')
      return tables[table]?.records[record] !== undefined
    })
  }
  async #tellWatched(person: string, base: string): Promise<void> {
    const seen = (await this.#bases.seen(base, [person])).get(person)
    if (seen !== undefined)
      await this.#tell(
        person,
        { kind: 'watching', records: [...(await this.#watchedIn(seen.base, person, base))] },
        base,
      )
  }
  async watch(
    actor: Actor,
    base: string,
    { table: name, record, on }: { readonly table: string; readonly record: string; readonly on: boolean },
  ): Promise<{ readonly watching: boolean } | Refusal> {
    const open = await this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    if (!actor.mayEdit) return refuse('not_allowed', mayOnlyRead)
    const table = find('table', open.base.tables, name)
    if (isRefusal(table)) return table
    if (table.records[record] === undefined) return refuse('not_there', `There is no record ${record} in ${table.name}`)
    await this.#watches.set(actor.person.id, base, table.id, record, on)
    await this.#tellWatched(actor.person.id, base)
    return { watching: on }
  }

  /** Who has mail waiting, and when it goes. */
  async #due(): Promise<readonly { readonly person: string; readonly at: number }[]> {
    const rows = await this.#db.all(
      `SELECT person, min(since) AS since, max(at) AS at FROM notifications WHERE mail = 'waits' AND NOT read
       GROUP BY person`,
    )
    return rows.map((row) => {
      const person = String(row.person),
        at = Math.min(Number(row.at) + quiet, Number(row.since) + longest)
      return { person, at: Math.max(at, this.#failed.get(person)?.next ?? 0) }
    })
  }
  async #look(): Promise<void> {
    try {
      const now = this.#clock.now()
      for (const { person, at } of await this.#due()) {
        if (at > now) continue
        // Marked as sent first, so that a server that stops in between never sends them twice.
        const rows = await this.#db.all(
          "UPDATE notifications SET mail = 'sent' WHERE person = $1 AND mail = 'waits' AND NOT read RETURNING *",
          [person],
        )
        this.#going.start('Mail about notifications', this.#send(person, rows))
      }
    } catch (error) {
      console.error('Mail about notifications could not be sent:', error)
    }
  }
  async #send(person: string, sent: readonly Readonly<Record<string, unknown>>[]): Promise<void> {
    const rows = sent
      .toSorted((one, other) => Number(other.at) - Number(one.at) || Number(other.nr) - Number(one.nr))
      .map((row) => keptIn(row))
    try {
      const identity = await this.#people.identity(person)
      if (identity === null || this.#isClosed || !(await this.settings(person)).email) return
      const show = this.#shower(personOf(identity)),
        items: InboxItem[] = [],
        { email } = identity.person
      for (const row of rows) {
        const item = await show(row)
        if (item !== undefined) items.push(item)
      }
      if (items.length === 0 || email === '' || this.#mail === undefined) return
      await this.#mail({ to: email, ...messageOf(items.slice(0, mostInMail), items.length, this.#origin) })
      this.#failed.delete(person)
    } catch (error) {
      if (this.#isClosed) return
      const times = (this.#failed.get(person)?.times ?? 0) + 1
      if (times < mostMails) {
        this.#failed.set(person, { times, next: this.#clock.now() + quiet * 2 ** times })
        await this.#db.run("UPDATE notifications SET mail = 'waits' WHERE id = ANY($1)", [rows.map(({ id }) => id)])
        await this.#alarm.wait()
      } else this.#failed.delete(person)
      console.error(`Mail about notifications failed ${times} times:`, error)
    }
  }
}
const always = (): boolean => true
