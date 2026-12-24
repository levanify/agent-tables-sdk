import { nameOf } from './cells.ts'
import { type Base, fieldsOf, type Row, type Table } from './model.ts'
import { type Json, type Put, same } from './tree.ts'
import { readable } from './values.ts'

const rowAt = (base: Base, table: string, id: string): Row | undefined => base.tables[table]?.records[id]

/** The records that a change touched, by table. A link shows at both ends, so it touches both. */
export function touchedBy(before: Base, after: Base, puts: readonly Put[]): ReadonlyMap<string, ReadonlySet<string>> {
  const touched = new Map<string, Set<string>>()
  const touch = (table: string, record: string) => {
    const records = touched.get(table) ?? new Set()
    records.add(record)
    touched.set(table, records)
  }
  for (const { at } of puts) {
    const [top, table, part, record] = at.split('/')
    if (top !== 'tables' || part !== 'records' || table === undefined || record === undefined) continue
    if (touched.get(table)?.has(record) === true) continue
    touch(table, record)
    for (const field of Object.values(after.tables[table]?.fields ?? {})) {
      if (field.kind !== 'link' || !field.holds) continue
      const [was, is] = [before, after].map((base) => rowAt(base, table, record)?.values[field.id])
      if (was === is) continue
      for (const id of Array.isArray(was) ? was : [])
        if (!(Array.isArray(is) && is.includes(id))) touch(field.table, id)
      for (const id of Array.isArray(is) ? is : [])
        if (!(Array.isArray(was) && was.includes(id))) touch(field.table, id)
    }
  }
  return touched
}

interface RecordDone {
  readonly did: 'added' | 'changed' | 'deleted'
  readonly table: Table
  readonly name: string
  /** The fields that are different now, by name, with what they hold. */
  readonly values: Readonly<Record<string, Json>>
}
/** What became of one record between two moments. */
export function recordDone(before: Base, after: Base, tableId: string, record: string): RecordDone | undefined {
  const was = before.tables[tableId],
    is = after.tables[tableId],
    isThere = is?.records[record] !== undefined
  if (is === undefined || !isThere) {
    if (was?.records[record] === undefined) return undefined
    return { did: 'deleted', table: was, name: nameOf(before, was, record), values: {} }
  }
  const isNew = was?.records[record] === undefined
  const values = Object.fromEntries(
    fieldsOf(is).flatMap((field) => {
      const value = readable(after, is, record, field)
      const changed =
        isNew || was === undefined
          ? value !== null
          : !same(value, readable(before, was, record, was.fields[field.id] ?? field))
      return changed ? [[field.name, value]] : []
    }),
  )
  return { did: isNew ? 'added' : 'changed', table: is, name: nameOf(after, is, record), values }
}

/** What programs can hear about. */
export const reportKinds = ['added', 'changed', 'deleted', 'commented'] as const
export type ReportKind = (typeof reportKinds)[number]
export interface Reported {
  readonly kind: ReportKind
  readonly table: { readonly id: string; readonly name: string }
  readonly record: { readonly id: string; readonly name: string }
  /** added and changed: the fields that are different now, by name, with their new values. */
  readonly values?: Readonly<Record<string, Json>>
  readonly comment?: { readonly by: string; readonly text: string }
}
export interface Wanted {
  readonly table?: string | undefined
  readonly kinds: readonly ReportKind[]
}
const mostReported = 500,
  /** In letters of JSON. */
  mostLetters = 1_000_000
/**
 * What a change did to records, for programs that follow a base. A very large change names only the first records,
 * and says how many more there are.
 */
export function reportOf(
  before: Base,
  after: Base,
  puts: readonly Put[],
  { table: only, kinds }: Wanted,
): { readonly changes: readonly Reported[]; readonly more: number } {
  const changes: Reported[] = []
  let more = 0,
    letters = 0
  for (const [tableId, records] of touchedIn(before, after, puts)) {
    if (only !== undefined && only !== tableId) continue
    for (const record of records) {
      if (changes.length >= mostReported || letters > mostLetters) {
        more++
        continue
      }
      const done = recordDone(before, after, tableId, record)
      if (done === undefined || !kinds.includes(done.did)) continue
      const { did, table, name, values } = done
      if (did === 'changed' && Object.keys(values).length === 0) continue
      letters += JSON.stringify(values).length
      changes.push({
        kind: did,
        table: { id: table.id, name: table.name },
        record: { id: record, name },
        ...(did === 'deleted' ? {} : { values }),
      })
    }
  }
  if (kinds.includes('commented'))
    for (const { at, before: was } of puts) {
      const [top, id = '', part] = at.split('/'),
        comment = after.comments[id],
        table = after.tables[comment?.table ?? '']
      if (top !== 'comments' || part !== undefined || was !== null || comment === undefined || table === undefined)
        continue
      if (only !== undefined && only !== table.id) continue
      changes.push({
        kind: 'commented',
        table: { id: table.id, name: table.name },
        record: { id: comment.record, name: nameOf(after, table, comment.record) },
        comment: { by: comment.byName, text: comment.text },
      })
    }
  return { changes, more }
}
/** Also the records of tables that came or went whole. */
function touchedIn(before: Base, after: Base, puts: readonly Put[]): ReadonlyMap<string, ReadonlySet<string>> {
  const touched = new Map(touchedBy(before, after, puts))
  for (const { at } of puts) {
    const [top, table = '', part] = at.split('/')
    if (top !== 'tables' || part !== undefined) continue
    const [was, is] = [before, after].map((base) => Object.keys(base.tables[table]?.records ?? {}))
    touched.set(table, new Set([...(was ?? []), ...(is ?? [])]))
  }
  return touched
}
