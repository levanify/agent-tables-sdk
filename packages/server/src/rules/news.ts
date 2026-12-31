import {
  type Base,
  type Change,
  type Comment,
  type InboxKind,
  mentionsIn,
  threadsOf,
  type Wrote,
  wroteIn,
} from '@agent-tables/engine'

/** A record as t_.../r_..., because an ID is only the record's own within its table. */
export const placeOf = (table: string, record: string): string => `${table}/${record}`

/** One thing to tell one person. */
export interface News {
  readonly person: string
  readonly kind: InboxKind
  readonly table: string
  readonly record: string
  readonly comment?: string
  readonly fields: readonly string[]
  /** How many more records it is about. */
  readonly more: number
}
/** One change of more records than this is told in one line. */
const mostLines = 3

/** What a change says that somebody may want to be told. */
export interface Told {
  /** Comments that are new. */
  readonly comments: readonly Comment[]
  /** People who are mentioned in a comment that was written anew, and were not before. */
  readonly added: readonly { readonly comment: Comment; readonly people: readonly string[] }[]
  readonly wrote: readonly Wrote[]
}
export function toldIn(before: Base, after: Base, change: Change): Told {
  const wrote = wroteIn(after, change.puts)
  // What is undone or brought back was told when it happened first.
  if (change.undoes !== undefined)
    return { comments: [], added: [], wrote: wrote.map((one) => ({ ...one, added: [] })) }
  const comments: Comment[] = [],
    added: Told['added'][number][] = []
  for (const { at, before: was } of change.puts) {
    const [top, id = '', part] = at.split('/'),
      comment = top === 'comments' ? after.comments[id] : undefined
    if (comment === undefined) continue
    if (part === undefined && was === null) comments.push(comment)
    if (part !== 'text') continue
    const had = mentionsIn(before.comments[id]?.text ?? '')
    added.push({ comment, people: mentionsIn(comment.text).filter((person) => !had.includes(person)) })
  }
  return { comments, added, wrote }
}
/** The records that it matters for who watches them. */
export const placesIn = ({ comments, wrote }: Told): ReadonlySet<string> =>
  new Set([
    ...comments.map(({ table, record }) => placeOf(table, record)),
    ...wrote.filter(({ isNew }) => !isNew).map(({ table, record }) => placeOf(table, record)),
  ])

/** Who is told what. Nobody hears of their own changes, and of what their agent does only where it mentions them. */
export function newsFor(
  after: Base,
  { by, via }: Pick<Change, 'by' | 'via'>,
  { comments, added, wrote }: Told,
  watching: ReadonlyMap<string, ReadonlyMap<string, boolean>>,
  wants: (person: string, kind: InboxKind) => boolean,
  /** Whether somebody sees this record, and this field if one is given. */
  sees: (person: string, table: string, record: string, field?: string) => boolean,
): readonly News[] {
  const news: News[] = []
  const hears = (person: string, kind: InboxKind) =>
    (person !== by || (via === 'agent' && kind === 'mention')) && wants(person, kind)
  const aboutComment = ({ id, table, record }: Comment, person: string, kinds: readonly InboxKind[]) => {
    const kind = kinds.find((one) => hears(person, one))
    if (kind !== undefined && sees(person, table, record))
      news.push({ person, kind, table, record, comment: id, fields: [], more: 0 })
  }
  for (const comment of comments) {
    const kinds = new Map<string, InboxKind[]>()
    const add = (person: string, kind: InboxKind) => kinds.set(person, [...(kinds.get(person) ?? []), kind])
    for (const person of mentionsIn(comment.text)) add(person, 'mention')
    const thread = threadsOf(after, comment.table, comment.record).find(({ comments }) => comments.includes(comment)),
      others = thread?.comments.filter((one) => one !== comment) ?? []
    for (const person of new Set(others.flatMap(({ by, text }) => [by, ...mentionsIn(text)]))) add(person, 'reply')
    const maker = after.tables[comment.table]?.records[comment.record]?.by,
      watchers = watching.get(placeOf(comment.table, comment.record)) ?? new Map<string, boolean>()
    for (const [person, on] of watchers) if (on) add(person, 'comment')
    if (maker !== undefined && !watchers.has(maker)) add(maker, 'comment')
    for (const [person, some] of kinds) aboutComment(comment, person, some)
  }
  for (const { comment, people } of added) for (const person of people) aboutComment(comment, person, ['mention'])

  // By person and kind, the records with the fields that were written in each.
  const lines = new Map<string, Map<string, Set<string>>>()
  const note = (person: string, kind: 'assigned' | 'change', { table, record, field }: Wrote) => {
    if (!hears(person, kind) || !sees(person, table, record, field)) return
    const line = `${kind} ${person}`,
      records = lines.get(line) ?? new Map<string, Set<string>>(),
      place = placeOf(table, record)
    lines.set(line, records.set(place, (records.get(place) ?? new Set()).add(field)))
  }
  for (const one of wrote)
    if (after.tables[one.table]?.fields[one.field]?.kind === 'person')
      for (const person of one.added) note(person, 'assigned', one)
  for (const one of wrote) {
    if (one.isNew) continue
    const place = placeOf(one.table, one.record)
    // One line is enough for a change that also puts the person in the record.
    for (const [person, on] of watching.get(place) ?? [])
      if (on && lines.get(`assigned ${person}`)?.has(place) !== true) note(person, 'change', one)
  }
  for (const [line, records] of lines) {
    const [kind, person = ''] = line.split(' ') as ['assigned' | 'change', string],
      all = [...records]
    const add = (place: string, fields: Iterable<string>, more: number) => {
      const [table = '', record = ''] = place.split('/')
      news.push({ person, kind, table, record, fields: [...fields], more })
    }
    const [first] = all
    if (first !== undefined && all.length > mostLines) add(first[0], first[1], all.length - 1)
    else for (const [place, fields] of all) add(place, fields, 0)
  }
  return news
}
