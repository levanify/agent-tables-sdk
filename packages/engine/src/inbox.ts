import { Schema } from 'effect'
import type { Base } from './model.ts'
import { int, list } from './schema.ts'
import { type Json, type Put, valueAt } from './tree.ts'

/**
 * What a person can be told about. mention: a comment names them. reply: somebody answers in a thread they are
 * in. comment: on a record they watch or made. assigned: they were put in a person field. change: a record they
 * watch was changed. When a comment is several of these, the first one counts.
 */
export const inboxKinds = ['mention', 'reply', 'comment', 'assigned', 'change'] as const
export const inboxKind = Schema.Literals(inboxKinds)
export type InboxKind = typeof inboxKind.Type

/** One line of what somebody is told, with the names that everything has now. */
export const inboxItem = Schema.Struct({
  id: Schema.String,
  kind: inboxKind,
  at: Schema.String,
  read: Schema.Boolean,
  /** The names of whoever did it. */
  who: Schema.Array(Schema.String),
  base: Schema.String,
  title: Schema.String,
  table: Schema.String,
  tableName: Schema.String,
  record: Schema.String,
  recordName: Schema.String,
  /** assigned, change: the names of the fields. */
  fields: Schema.Array(Schema.String),
  /** mention, reply, comment: the start of what was written, or the names of its files. */
  text: Schema.optional(Schema.String),
  /** How many more records the same change was about. */
  more: int,
})
export type InboxItem = typeof inboxItem.Type
export const inbox = Schema.Struct({ unread: int, items: Schema.Array(inboxItem), next: Schema.optional(int) })
export type Inbox = typeof inbox.Type

export const inboxSettings = Schema.Struct({
  /** What the person is not told about. */
  off: list(inboxKind, inboxKinds.length),
  email: Schema.Boolean,
})
export type InboxSettings = typeof inboxSettings.Type

const mostNamed = 3
const listed = new Intl.ListFormat('en-GB', { type: 'conjunction' })
const inWords = (names: readonly string[], more: (count: number) => string): string =>
  listed.format(
    names.length <= mostNamed ? names : [...names.slice(0, mostNamed - 1), more(names.length - mostNamed + 1)],
  )
const alsoIn = (more: number): string =>
  more === 0 ? '' : more === 1 ? ' and 1 more record' : ` and ${more} more records`
/** Who did what to which record, as one sentence. */
export function inboxText({ kind, who, fields, recordName, more }: InboxItem): string {
  const people = inWords(who, (count) => `${count} others`),
    named = inWords(fields, (count) => `${count} more fields`)
  switch (kind) {
    case 'mention':
      return `${people} mentioned you on ${recordName}`
    case 'reply':
      return `${people} answered in a thread on ${recordName}`
    case 'comment':
      return `${people} commented on ${recordName}`
    case 'assigned':
      return `${people} put you in ${named} of ${recordName}${alsoIn(more)}`
    case 'change':
      return `${people} changed ${named} of ${recordName}${alsoIn(more)}`
  }
}

/** A field of one record that a change wrote, with the texts in a list that are new in it. */
export interface Wrote {
  readonly table: string
  readonly record: string
  readonly field: string
  readonly isNew: boolean
  readonly added: readonly string[]
}
const textsIn = (value: Json): readonly string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []
/**
 * Which fields of which records a change wrote. A link counts at both of its ends. Records that were deleted, and
 * tables that came whole, are left out.
 */
export function wroteIn(after: Base, puts: readonly Put[]): readonly Wrote[] {
  const wrote: Wrote[] = []
  const note = (table: string, record: string, field: string, isNew: boolean, before: Json, now: Json) => {
    const had = textsIn(before),
      has = textsIn(now)
    wrote.push({ table, record, field, isNew, added: has.filter((one) => !had.includes(one)) })
    const kind = after.tables[table]?.fields[field]
    if (kind?.kind !== 'link') return
    const other = after.tables[kind.table]
    for (const id of new Set([...had, ...has]))
      if (had.includes(id) !== has.includes(id) && other?.records[id] !== undefined)
        wrote.push({ table: kind.table, record: id, field: kind.mirror, isNew: false, added: [] })
  }
  for (const { at, before, after: now } of puts) {
    const [top, table = '', part, record = '', what, field] = at.split('/')
    if (top !== 'tables' || part !== 'records') continue
    if (what === 'values' && field !== undefined) note(table, record, field, false, before, now)
    if (what !== undefined || now === null) continue
    const had = valueAt(before, 'values') as Readonly<Record<string, Json>> | null,
      has = (valueAt(now, 'values') ?? {}) as Readonly<Record<string, Json>>
    for (const id of new Set([...Object.keys(had ?? {}), ...Object.keys(has)]))
      note(table, record, id, before === null, had?.[id] ?? null, has[id] ?? null)
  }
  return wrote
}
