// biome-ignore lint/suspicious/noImportCycles: equal values are found in cells, and a cell can show what was found.
import { cell, lookedUp, lookOf, textOf } from './cells.ts'
import { type Base, type Field, type FieldOf, type Kind, type Row, recordsOf, showsEach, type Table } from './model.ts'

/** How two values are compared: as records or people, as numbers, as days, or in the words people read. */
type Way = 'ids' | 'number' | 'day' | 'text'
type Index = ReadonlyMap<string, readonly Row[]>
/** What was looked up for one state of a base, where it depends on more than the records of one table. */
export type Indexes = Map<string, Index>

/** Fields whose values nobody could mean to compare. */
export const canPair = ({ kind }: Field): boolean => kind !== 'files' && kind !== 'signature' && kind !== 'button'
const numeric: readonly Kind[] = ['number', 'rating', 'duration', 'counter'],
  days: readonly Kind[] = ['date', 'madeAt', 'changedAt']
/** The value and the settings of the field say all there is about these. */
const ownKinds: ReadonlySet<Kind> = new Set([
  'text',
  'long',
  'email',
  'url',
  'phone',
  'checkbox',
  'rating',
  'number',
  'date',
  'choice',
  'choices',
  'duration',
  'barcode',
  'location',
  'counter',
])
function wayOf(base: Base, table: Table, here: Field, target: Table, there: Field): Way {
  const one = lookOf(base, here, table).field,
    other = lookOf(base, there, target).field
  if (
    (one.kind === 'link' && other.kind === 'link' && one.table === other.table) ||
    (one.kind === 'person' && other.kind === 'person')
  )
    return 'ids'
  if (numeric.includes(one.kind) && numeric.includes(other.kind)) return 'number'
  if (!days.includes(one.kind) || !days.includes(other.kind)) return 'text'
  const isTimed = (field: Field) => field.kind !== 'date' || field.time
  return isTimed(one) && isTimed(other) ? 'text' : 'day'
}
/** What two equal values have in common. Undefined for a blank, which equals nothing. */
function keyOf(base: Base, table: Table, row: Row, field: Field, way: Way): string | undefined {
  const value = cell(base, table, row, field)
  if (field.kind === 'checkbox') return value === true ? 'yes' : 'no'
  if (value === undefined) return undefined
  if (way === 'number') return typeof value === 'number' ? String(value) : undefined
  if (way === 'day') return String(value).slice(0, 10)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (Array.isArray(value)) {
    const items = value as readonly string[]
    if (way === 'ids') return [...items].sort().join(' ')
    const each = showsEach(field) ? lookedUp(base, field, items, table) : undefined,
      texts =
        each === undefined
          ? items.map((one) => textOf(base, field, [one], table))
          : each.cells.map((one) => textOf(base, each.look, one, each.table))
    return texts.sort().join(', ').trim().toLowerCase() || undefined
  }
  // A price of $1,200 is found by 1200, and a record number by INV-0042.
  const { kind } = typeof value === 'number' ? lookOf(base, field, table).field : field
  return typeof value === 'number' && kind !== 'counter' && kind !== 'duration'
    ? String(value)
    : textOf(base, field, value, table).trim().toLowerCase() || undefined
}

const kept = new WeakMap<Table['records'], Map<string, { readonly fields: readonly Field[]; readonly index: Index }>>()
/**
 * The records of the other table by their values. It lasts as long as the records stay the same, where nothing else
 * decides what they say, and otherwise as long as the base does.
 */
function indexOf(
  base: Base,
  target: Table,
  by: readonly { readonly there: Field; readonly way: Way }[],
  indexes: Indexes,
): Index {
  const fields = by.map(({ there }) => there),
    name = `${target.id} ${by.map(({ there, way }) => `${there.id} ${way}`).join(' ')}`,
    isOwn = by.every(({ there, way }) => ownKinds.has(there.kind) || (there.kind === 'person' && way === 'ids'))
  const known = isOwn ? kept.get(target.records)?.get(name) : undefined
  if (known?.fields.every((field, at) => field === fields[at])) return known.index
  const now = indexes.get(name)
  if (now !== undefined) return now
  const index = new Map<string, Row[]>()
  // A field that leads back here finds nothing yet, so a loop ends.
  indexes.set(name, new Map())
  try {
    for (const row of recordsOf(target)) {
      const key = jointKey(by.map(({ there, way }) => keyOf(base, target, row, there, way)))
      if (key === undefined) continue
      const same = index.get(key)
      if (same === undefined) index.set(key, [row])
      else same.push(row)
    }
  } finally {
    indexes.delete(name)
  }
  if (isOwn) kept.set(target.records, (kept.get(target.records) ?? new Map()).set(name, { fields, index }))
  else indexes.set(name, index)
  return index
}
const jointKey = (keys: readonly (string | undefined)[]): string | undefined =>
  keys.includes(undefined) ? undefined : keys.join('\0')

/** The records of the other table that have the same values, and a key that is the same wherever they are. */
export function matching(
  base: Base,
  table: Table,
  row: Row,
  field: FieldOf<'match'>,
  indexes: Indexes,
): { readonly key: string; readonly target: Table; readonly rows: readonly Row[] } | undefined {
  const target = base.tables[field.table]
  if (target === undefined) return undefined
  const by: { readonly there: Field; readonly way: Way }[] = [],
    keys: (string | undefined)[] = []
  for (const pair of field.pairs) {
    const here = table.fields[pair.here],
      there = target.fields[pair.there]
    // Without one of its fields it would find far too many.
    if (here === undefined || there === undefined) return undefined
    const way = wayOf(base, table, here, target, there)
    by.push({ there, way })
    keys.push(keyOf(base, table, row, here, way))
  }
  const key = jointKey(keys)
  return key === undefined ? undefined : { key, target, rows: indexOf(base, target, by, indexes).get(key) ?? [] }
}
