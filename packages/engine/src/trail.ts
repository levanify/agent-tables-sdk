import { nameOf, numberText, textOf } from './cells.ts'
import type { Change } from './change.ts'
import type { Base, Field, FieldOf, Table, Value } from './model.ts'
import { type Json, type Put, same, valueAt } from './tree.ts'

/** The links in the values of a record: which records it leads to. */
const recordsIn = (values: Json): readonly string[] => {
  const all = typeof values === 'object' && values !== null && !Array.isArray(values) ? Object.values(values) : [values]
  return all.flatMap((value) =>
    Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id.startsWith('r_')) : [],
  )
}
/**
 * The IDs a change says something about: records whose values changed, records that were linked or no longer
 * are, and tables that came or went whole. The server finds the changes of one record by these.
 */
export function touchedIn(puts: readonly Put[]): readonly string[] {
  const touched = new Set<string>()
  for (const { at, before, after } of puts) {
    const [top, table = '', part, record = '', what] = at.split('/')
    if (top !== 'tables') continue
    if (part === undefined) touched.add(table)
    if (part !== 'records' || what === 'order') continue
    touched.add(record)
    const [was, now] =
      what === undefined ? [valueAt(before, 'values'), valueAt(after, 'values')] : ([before, after] as const)
    const left = recordsIn(was),
      right = recordsIn(now)
    for (const id of left) if (!right.includes(id)) touched.add(id)
    for (const id of right) if (!left.includes(id)) touched.add(id)
  }
  return [...touched]
}
/** Whether a step can be about this record, so that the others of a large change need no reading. */
export const isAbout = ({ at, before, after }: Put, table: string, record: string): boolean =>
  at === `tables/${table}` ||
  at.startsWith(`tables/${table}/records/${record}/`) ||
  at === `tables/${table}/records/${record}` ||
  (/^tables\/[^/]+\/records\//.test(at) && touchedIn([{ at, before, after }]).includes(record))

export interface FieldChange {
  readonly field: string
  /** In words. For a link: what was taken out and what was put in. Empty is blank. */
  readonly before: string
  readonly after: string
}
export interface RecordChange extends Pick<Change, 'id' | 'revision' | 'at' | 'by' | 'byName' | 'via' | 'says'> {
  readonly what: 'added' | 'changed' | 'deleted'
  readonly fields: readonly FieldChange[]
}
const longest = 1_000
const listIn = (value: Json | undefined): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : []

const decimalsOf = ({ format }: FieldOf<'number'>, value: number): number =>
  /\.(\d*[1-9])/.exec((format === 'percent' ? value * 100 : value).toFixed(8))?.[1]?.length ?? 0

/** An old value in words. Names are the ones of today, and what is gone since then is said to be. */
function inWords(base: Base, table: Table, field: Field, value: Json | undefined): string {
  if (value === undefined || value === null) return ''
  let text: string
  if (field.kind === 'link') {
    const target = base.tables[field.table]
    text = listIn(value)
      .map((id) => (target?.records[id] === undefined ? 'a deleted record' : nameOf(base, target, id)))
      .join(', ')
  } else if (field.kind === 'choice' || field.kind === 'choices')
    text = (Array.isArray(value) ? value : [value])
      .map(
        (id) =>
          field.options.find((option) => option.id === id)?.name ??
          (String(id).startsWith('o_') ? 'a deleted option' : String(id)),
      )
      .join(', ')
  // A value from before the field became another kind may not fit it.
  else if (field.kind === 'checkbox' && typeof value !== 'boolean') text = String(value)
  // A field may show 18.5 as 19, but its history says what the value was.
  else if (field.kind === 'number' && typeof value === 'number')
    text = numberText(value, { ...field, decimals: Math.max(field.decimals, decimalsOf(field, value)) })
  else text = textOf(base, field, value as Value, table)
  return text.length > longest ? `${text.slice(0, longest)}…` : text
}

/** What one change did to one record, or nothing. */
export function recordChange(base: Base, table: Table, record: string, change: Change): RecordChange | undefined {
  const { id, revision, at, by, byName, via, says } = change,
    place = `tables/${table.id}/records/${record}`
  const first = new Map<string, Json>(),
    last = new Map<string, Json>()
  let was: boolean | undefined, is: boolean | undefined
  const note = (field: string, before: Json, after: Json) => {
    if (!first.has(field)) first.set(field, before)
    last.set(field, after)
  }
  const mirrored = Object.values(table.fields).filter((field) => field.kind === 'link' && !field.holds)
  const taken = new Map<string, Set<string>>(),
    given = new Map<string, Set<string>>()
  for (const put of change.puts) {
    if (put.at === place || put.at === `tables/${table.id}`) {
      const inside = (value: Json) => (put.at === place ? value : valueAt(value, `records/${record}`))
      const before = inside(put.before),
        after = inside(put.after)
      if (before === null && after === null) continue
      was ??= before !== null
      is = after !== null
      const left = (valueAt(before, 'values') ?? {}) as Readonly<Record<string, Json>>,
        right = (valueAt(after, 'values') ?? {}) as Readonly<Record<string, Json>>
      for (const field of new Set([...Object.keys(left), ...Object.keys(right)]))
        note(field, left[field] ?? null, right[field] ?? null)
    } else if (put.at.startsWith(`${place}/values/`)) note(put.at.slice(place.length + 8), put.before, put.after)
    const [, source, part, other = '', what, name] = put.at.split('/')
    if (part !== 'records') continue
    // The other end of a link: the change was made in a record that leads here.
    for (const field of mirrored) {
      if (field.kind !== 'link' || field.table !== source || (what === 'values' && name !== field.mirror)) continue
      if (what !== undefined && what !== 'values') continue
      const inside = (value: Json) => listIn(what === undefined ? valueAt(value, `values/${field.mirror}`) : value)
      const had = inside(put.before).includes(record),
        has = inside(put.after).includes(record)
      if (had === has) continue
      const [to, from] = has ? [given, taken] : [taken, given]
      if (from.get(field.id)?.delete(other) === true) continue
      to.set(field.id, (to.get(field.id) ?? new Set()).add(other))
    }
  }
  const fields = Object.values(table.fields).flatMap((field): readonly FieldChange[] => {
    let before: Json | undefined, after: Json | undefined
    if (field.kind === 'link' && !field.holds) {
      before = [...(taken.get(field.id) ?? [])]
      after = [...(given.get(field.id) ?? [])]
    } else {
      before = first.get(field.id)
      after = last.get(field.id)
      if (field.kind === 'link') {
        const left = listIn(before),
          right = listIn(after)
        before = left.filter((one) => !right.includes(one))
        after = right.filter((one) => !left.includes(one))
      }
    }
    return same(before, after)
      ? []
      : [{ field: field.name, before: inWords(base, table, field, before), after: inWords(base, table, field, after) }]
  })
  const what = was === is ? 'changed' : is === true ? 'added' : 'deleted'
  if (what === 'changed' && fields.length === 0) return undefined
  return { id, revision, at, by, byName, via, says, what, fields }
}
