import type { People } from '@agent-access/client'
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
import { z } from 'zod'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Crowd } from './crowd.ts'
import { messageOf } from './inbox-mail.ts'
import type { Mail } from './mail.ts'
import { type News, newsFor, placesIn, toldIn } from './news.ts'
import { type Actor, mayOnlyRead, personOf } from './people.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'
import { Watches } from './watches.ts'

const minute = 60_000
/** Changes of one record that are no further apart than this become one line. */
const together = 10 * minute
/** Mail waits until nothing has happened for this long, but no longer than that in all. */
const quiet = 5 * minute,
  longest = 30 * minute
const mostMails = 3
/** Looks at the clock at least this often, in case it was set or the machine slept. */
const lookEvery = minute
/** What a person has beyond this is forgotten, the oldest first. */
const mostKept = 500
const mostInMail = 50

const texts = z.array(z.string())
const kept = z.object({
  id: z.string(),
  base: z.string(),
  kind: inboxKind,
  tbl: z.string(),
  record: z.string(),
  comment: z.string().nullable(),
  who: z.string().transform((text) => texts.parse(JSON.parse(text))),
  fields: z.string().transform((text) => texts.parse(JSON.parse(text))),
  more: z.number(),
  at: z.number(),
  read: z.number(),
})
type Kept = z.output<typeof kept>
interface Shown {
  readonly now: Base
  readonly title: string
  readonly names: MakerNames | undefined
}
type Listener = (person: string, event: LiveEvent, base?: string) => void
const joined = (some: readonly string[], more: readonly string[]) => JSON.stringify([...new Set([...some, ...more])])

/**
 * What people are told about records, and the records they watch. A line keeps only IDs. Names and texts are looked
 * up each time it is shown, together with whether the person may still see the record.
 */
export class Inbox {
  readonly #store: Store
  readonly #bases: Bases
  readonly #people: People
  readonly #clock: Clock
  readonly #origin: string
  readonly #mail: Mail | undefined
  readonly #watches: Watches
  readonly #listeners = new Set<Listener>()
  readonly #failed = new Map<string, { readonly times: number; readonly next: number }>()
  #hearing: Promise<void> | undefined
  #callOff = (): void => undefined
  #isClosed = false
  constructor(
    {
      store,
      bases,
      crowd,
      people,
      clock,
    }: {
      readonly store: Store
      readonly bases: Bases
      readonly crowd: Crowd
      readonly people: People
      readonly clock: Clock
    },
    origin: string,
    mail?: Mail,
  ) {
    this.#store = store
    this.#bases = bases
    this.#people = people
    this.#clock = clock
    this.#origin = origin
    this.#mail = mail
    this.#watches = new Watches(store)
    bases.watch((base, change, before, after) => {
      const hear = () => {
        if (!this.#isClosed) this.#hear(base, change, before, after)
      }
      // The change is saved. Telling about it must not make it look as if it had failed.
      const failed = (error: unknown) => console.error('Nobody could be told about a change:', error)
      if (this.#hearing === undefined && crowd.isFresh(base))
        try {
          return hear()
        } catch (error) {
          return failed(error)
        }
      // A form or a workflow can change a base that nobody has opened for a while. In the order in which it happened.
      const turn = (this.#hearing ?? Promise.resolve())
        .then(() => crowd.load(base))
        .then(hear)
        .catch(failed)
        .finally(() => {
          if (this.#hearing === turn) this.#hearing = undefined
        })
      this.#hearing = turn
    })
    // Mail that still waits from before the server stopped.
    if (mail !== undefined) this.#callOff = clock.after(0, () => this.#look())
  }
  close(): void {
    this.#isClosed = true
    this.#callOff()
  }
  readonly listen = (listener: Listener): void => {
    this.#listeners.add(listener)
  }
  #tell(person: string, event: LiveEvent, base?: string): void {
    for (const listener of this.#listeners) listener(person, event, base)
  }
  get sendsMail(): boolean {
    return this.#mail !== undefined
  }

  #hear(base: string, change: Change, before: Base, after: Base): void {
    const told = toldIn(before, after, change)
    if (change.via === 'web')
      for (const { table, record, by } of told.comments)
        if (this.#watches.start(by, base, table, record)) this.#tellWatched(by, base)
    const settings = new Map<string, InboxSettings>()
    const wants: Parameters<typeof newsFor>[4] = (person, kind) => {
      const known = settings.get(person) ?? this.settings(person)
      settings.set(person, known)
      return !known.off.includes(kind)
    }
    const seen = new Map<string, Base | undefined>()
    const sees: Parameters<typeof newsFor>[5] = (person, table, record, field) => {
      if (!seen.has(person)) seen.set(person, this.#bases.seen(base, person)?.base)
      const at = seen.get(person)?.tables[table]
      return at?.records[record] !== undefined && (field === undefined || at.fields[field] !== undefined)
    }
    const news = newsFor(after, change, told, this.#watches.around(base, placesIn(told)), wants, sees)
    if (news.length === 0) return
    this.#store.together(() => {
      for (const one of news) this.#keep(base, one, change.byName, settings.get(one.person)?.email === true)
    })
    for (const person of new Set(news.map((one) => one.person))) {
      this.#store.run(
        'DELETE FROM notifications WHERE person = ? AND id NOT IN (SELECT id FROM notifications WHERE person = ? ORDER BY at DESC, rowid DESC LIMIT ?)',
        person,
        person,
        mostKept,
      )
      this.#tell(person, { kind: 'inbox' })
    }
    if (this.#mail !== undefined) this.#wait()
  }
  #keep(base: string, { person, kind, table, record, comment, fields, more }: News, byName: string, email: boolean) {
    const now = this.#clock.now()
    const last =
      comment !== undefined
        ? undefined
        : this.#store.one(
            `SELECT id, who, fields, more FROM notifications WHERE person = ? AND base = ? AND kind = ? AND tbl = ?
             AND record = ? AND read = 0 AND mail <> 'sent' AND at > ? ORDER BY at DESC LIMIT 1`,
            person,
            base,
            kind,
            table,
            record,
            now - together,
          )
    if (last !== undefined) {
      const { who, fields: before } = kept.pick({ who: true, fields: true }).parse(last)
      this.#store.run(
        'UPDATE notifications SET who = ?, fields = ?, more = ?, at = ? WHERE id = ?',
        joined(who, [byName]),
        joined(before, fields),
        Math.max(more, Number(last['more'])),
        now,
        String(last['id']),
      )
      return
    }
    this.#store.run(
      'INSERT INTO notifications VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
      newId('i_'),
      person,
      base,
      kind,
      table,
      record,
      comment ?? null,
      joined([byName], []),
      joined(fields, []),
      more,
      now,
      now,
      email && this.#mail !== undefined ? 'waits' : 'no',
    )
  }

  /** Newest first. Lines about what the person can no longer see, or what is gone, are left out. */
  list(actor: Actor, { after = 0, limit = 30, unread = false } = {}): InboxShown {
    const show = this.#shower(actor),
      items: InboxItem[] = []
    let count = 0,
      seen = 0,
      hasMore = false
    for (const row of this.#rows(actor.person.id)) {
      if (row.read === 1 && (unread || hasMore)) continue
      const item = show(row)
      if (item === undefined) continue
      if (!item.read) count++
      if (seen++ < after) continue
      if (items.length < limit) items.push(item)
      else hasMore = true
    }
    return { unread: count, items, ...(hasMore ? { next: after + limit } : {}) }
  }
  #rows(person: string, where = ''): readonly Kept[] {
    return this.#store
      .all(`SELECT * FROM notifications WHERE person = ? ${where} ORDER BY at DESC, rowid DESC`, person)
      .map((row) => kept.parse(row))
  }
  /** A base as this person sees it now, with what they read instead of the names of hidden forms and workflows. */
  #shown(actor: Actor, base: string): Shown | undefined {
    const seen = this.#bases.open(actor, base)
    if (isRefusal(seen)) return undefined
    return {
      now: seen.base,
      title: this.#bases.title(base),
      names: seen.limited ? makerNames(this.#bases.whole(base).base, seen.base) : undefined,
    }
  }
  /** Reads each base once for all lines of one answer. */
  #shower(actor: Actor): (row: Kept) => InboxItem | undefined {
    const bases = new Map<string, Shown | undefined>(),
      person = actor.person.id
    return ({ base, kind, tbl, record: first, comment: id, fields, who, ...row }) => {
      if (!bases.has(base)) bases.set(base, this.#shown(actor, base))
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
        read: row.read === 1,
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
  read(person: string, ids?: readonly string[]): void {
    const count =
      ids === undefined
        ? this.#store.run('UPDATE notifications SET read = 1 WHERE person = ? AND read = 0', person)
        : this.#store.run(
            'UPDATE notifications SET read = 1 WHERE person = ? AND read = 0 AND id IN (SELECT value FROM json_each(?))',
            person,
            JSON.stringify(ids),
          )
    if (count > 0) this.#tell(person, { kind: 'inbox' })
  }

  settings(person: string): InboxSettings {
    const row = this.#store.one('SELECT off, email FROM notification_settings WHERE person = ?', person)
    return row === undefined
      ? { off: [], email: true }
      : { off: z.array(inboxKind).parse(JSON.parse(String(row['off']))), email: row['email'] === 1 }
  }
  change(person: string, { off, email }: InboxSettings): void {
    this.#store.run(
      'INSERT OR REPLACE INTO notification_settings VALUES (?, ?, ?)',
      person,
      JSON.stringify([...new Set(off)]),
      email ? 1 : 0,
    )
    if (!email) this.#store.run("UPDATE notifications SET mail = 'no' WHERE person = ? AND mail = 'waits'", person)
  }

  /** The records that the person watches and sees. */
  watched(actor: Actor, base: string): readonly string[] {
    const open = this.#bases.open(actor, base)
    return isRefusal(open) ? [] : this.#watchedIn(open.base, actor.person.id, base)
  }
  #watchedIn({ tables }: Base, person: string, base: string): readonly string[] {
    return this.#watches.of(person, base).filter((place) => {
      const [table = '', record = ''] = place.split('/')
      return tables[table]?.records[record] !== undefined
    })
  }
  #tellWatched(person: string, base: string): void {
    const seen = this.#bases.seen(base, person)
    if (seen !== undefined)
      this.#tell(person, { kind: 'watching', records: [...this.#watchedIn(seen.base, person, base)] }, base)
  }
  watch(
    actor: Actor,
    base: string,
    { table: name, record, on }: { readonly table: string; readonly record: string; readonly on: boolean },
  ): { readonly watching: boolean } | Refusal {
    const open = this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    if (!actor.mayEdit) return refuse('not_allowed', mayOnlyRead)
    const table = find('table', open.base.tables, name)
    if (isRefusal(table)) return table
    if (table.records[record] === undefined) return refuse('not_there', `There is no record ${record} in ${table.name}`)
    this.#watches.set(actor.person.id, base, table.id, record, on)
    this.#tellWatched(actor.person.id, base)
    return { watching: on }
  }

  /** Who has mail waiting, and when it goes. */
  #due(): readonly { readonly person: string; readonly at: number }[] {
    return this.#store
      .all(
        `SELECT person, min(since) AS since, max(at) AS at FROM notifications WHERE mail = 'waits' AND read = 0 GROUP BY person`,
      )
      .map((row) => {
        const person = String(row['person']),
          at = Math.min(Number(row['at']) + quiet, Number(row['since']) + longest)
        return { person, at: Math.max(at, this.#failed.get(person)?.next ?? 0) }
      })
  }
  #wait(): void {
    this.#callOff()
    const next = Math.min(...this.#due().map(({ at }) => at))
    if (next === Number.POSITIVE_INFINITY) return
    const pause = Math.max(0, Math.min(next - this.#clock.now(), lookEvery))
    this.#callOff = this.#clock.after(pause, () => this.#look())
  }
  #look(): void {
    try {
      const now = this.#clock.now()
      for (const { person, at } of this.#due()) if (at <= now) void this.#send(person)
    } catch (error) {
      console.error('Mail about notifications could not be sent:', error)
    }
    this.#wait()
  }
  /** Marks the lines as sent first, so that a server that stops in between never sends them twice. */
  async #send(person: string): Promise<void> {
    const rows = this.#rows(person, "AND mail = 'waits' AND read = 0"),
      ids = JSON.stringify(rows.map(({ id }) => id))
    const mark = (mail: 'no' | 'waits' | 'sent') =>
      this.#store.run('UPDATE notifications SET mail = ? WHERE id IN (SELECT value FROM json_each(?))', mail, ids)
    mark('sent')
    try {
      const identity = await this.#people.identity(person)
      if (identity === null || this.#isClosed) return
      const show = this.#shower(personOf(identity)),
        items = rows.flatMap((row) => show(row) ?? []),
        { email } = identity.person
      if (items.length === 0 || email === '' || this.#mail === undefined) return
      await this.#mail({ to: email, ...messageOf(items.slice(0, mostInMail), items.length, this.#origin) })
      this.#failed.delete(person)
    } catch (error) {
      if (this.#isClosed) return
      const times = (this.#failed.get(person)?.times ?? 0) + 1
      if (times < mostMails) {
        this.#failed.set(person, { times, next: this.#clock.now() + quiet * 2 ** times })
        mark('waits')
        this.#wait()
      } else this.#failed.delete(person)
      console.error(`Mail about notifications failed ${times} times:`, error)
    }
  }
}
