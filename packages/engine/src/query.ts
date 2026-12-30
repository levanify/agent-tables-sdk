// biome-ignore lint/suspicious/noImportCycles: a filter reads cells, and a rollup counts the records that pass a filter.
import { type Cell, cell, gather, isList, lookOf, numberText, textOf } from './cells.ts'
import { dayOf, daysOf } from './days.ts'
import { exactDuration, secondsIn } from './durations.ts'
import { rulesIn } from './filters.ts'
import {
  type Base,
  type Field,
  type Filter,
  isWorkedOut,
  type Measure,
  type Row,
  type Rule,
  recordsOf,
  type Sort,
  type Table,
  type Value,
} from './model.ts'
import { numberFrom } from './numbers.ts'
import { distance, pointOf } from './places.ts'

export { dayOf }

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const isDate = (field: Field) => field.kind === 'date' || field.kind === 'madeAt' || field.kind === 'changedAt'
function order(field: Field, a: Cell, b: Cell): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (field.kind === 'choice') {
    const at = (value: Cell) => field.options.findIndex(({ id }) => id === value)
    return at(a) - at(b)
  }
  if (isDate(field)) return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
  return collator.compare(String(a), String(b))
}
/** What a rule names, as the number that a worked-out field has: only its values tell that it has numbers. */
function asNumber(base: Base, table: Table, field: Field, wanted: Value): Value {
  if (typeof wanted !== 'string') return wanted
  const look = lookOf(base, field, table).field
  if (look.kind === 'duration') return secondsIn(wanted, look.seconds) ?? wanted
  const prefix = look.kind === 'counter' ? (look.prefix ?? '') : '',
    text = wanted.trim(),
    hasPrefix = text.toLowerCase().startsWith(prefix.toLowerCase())
  return numberFrom(hasPrefix ? text.slice(prefix.length) : text, look.kind === 'number' ? look.symbol : '') ?? wanted
}
const isSaid = (value: Rule['value']): value is Value =>
  value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)
/** Less than 0 is before what the rule names, 0 is in it, more is after it. A day covers all its hours. */
function placed({ zone }: Base, field: Field, now: Value, wanted: Value): number {
  if (!isDate(field)) return order(field, now, wanted)
  const { from, to } = daysOf(wanted, zone) ?? { from: String(wanted), to: String(wanted) },
    have = from.length === 10 ? String(now).slice(0, 10) : String(now)
  return have < from ? -1 : have > to ? 1 : 0
}
function passes(base: Base, table: Table, row: Row, { field: id, test, value: written, to: until }: Rule): boolean {
  const field = table.fields[id]
  if (field === undefined) return true
  const now = cell(base, table, row, field)
  if (field.kind === 'checkbox') {
    const isOn = now === true
    return test === 'empty' ? !isOn : test === 'filled' ? isOn : (test === 'isNot') !== (isOn === (written === true))
  }
  if (test === 'empty') return now === undefined
  if (test === 'filled') return now !== undefined
  if (test === 'hasPoint' || test === 'noPoint') return pointsIn(now).length > 0 === (test === 'hasPoint')
  // A rule that is not finished yet lets everything pass.
  if (!isSaid(written) || ((test === 'between' || test === 'near') && !isSaid(until))) return true
  if (test === 'near') {
    const middle = pointOf(written)
    return middle === undefined || pointsIn(now).some((point) => distance(middle, point) <= Number(until))
  }
  if (test === 'contains' || test === 'containsNot' || test === 'startsWith' || test === 'endsWith') {
    const text = textOf(base, field, now, table).toLowerCase(),
      part = String(written).toLowerCase()
    if (test === 'startsWith') return text.startsWith(part)
    if (test === 'endsWith') return text.endsWith(part)
    return text.includes(part) === (test === 'contains')
  }
  const isNumber = typeof now === 'number' && isWorkedOut(field),
    wanted = isNumber ? asNumber(base, table, field, written) : written,
    to = isNumber && isSaid(until) ? asNumber(base, table, field, until) : until
  const list: readonly string[] = Array.isArray(wanted) ? wanted : [String(wanted)]
  if (test === 'anyOf' || test === 'noneOf' || test === 'allOf') {
    const mine: readonly string[] = Array.isArray(now) ? now : now === undefined ? [] : [String(now)]
    if (test === 'allOf') return list.every((one) => mine.includes(one))
    return mine.some((one) => list.includes(one)) === (test === 'anyOf')
  }
  if (Array.isArray(now))
    return (now.length === list.length && list.every((one) => now.includes(one))) === (test === 'is')
  if (test === 'is' || test === 'isNot') {
    const equal =
      isDate(field) && now !== undefined
        ? placed(base, field, now, wanted) === 0
        : typeof now === 'string'
          ? now.toLowerCase() === String(wanted).toLowerCase()
          : now === wanted
    return equal === (test === 'is')
  }
  if (now === undefined) return false
  const compared = placed(base, field, now, wanted)
  switch (test) {
    case 'more':
      return compared > 0
    case 'less':
      return compared < 0
    case 'atLeast':
      return compared >= 0
    case 'atMost':
      return compared <= 0
    case 'between':
      return compared >= 0 && isSaid(to) && placed(base, field, now, to) <= 0
  }
}
/** A lookup can show several locations. */
const pointsIn = (value: Cell) =>
  (Array.isArray(value) ? (value as readonly string[]) : [value]).flatMap((one) => pointOf(one) ?? [])
export function passesAll(base: Base, table: Table, row: Row, filter: Filter | undefined): boolean {
  if (filter === undefined) return true
  const { match, rules } = filter,
    // An empty group says nothing, so it neither lets a record in nor keeps it out.
    inner = filter.groups?.filter((group) => rulesIn(group).length > 0) ?? []
  if (rules.length === 0 && inner.length === 0) return true
  return match === 'all'
    ? rules.every((rule) => passes(base, table, row, rule)) && inner.every((one) => passesAll(base, table, row, one))
    : rules.some((rule) => passes(base, table, row, rule)) || inner.some((one) => passesAll(base, table, row, one))
}

/** What to look for, out of what somebody typed in a search box. */
export const wordsIn = (search: string): string => search.trim().toLowerCase()
/** Whether a cell has these words in it, as it is shown. */
export const hasWords = (base: Base, table: Table, row: Row, field: Field, words: string): boolean =>
  textOf(base, field, cell(base, table, row, field), table)
    .toLowerCase()
    .includes(words)
export interface Query {
  readonly filter?: Filter | undefined
  readonly sorts?: readonly Sort[]
  readonly search?: string | undefined
}
export function query(base: Base, table: Table, { filter, sorts = [], search = '' }: Query): readonly Row[] {
  const words = wordsIn(search),
    fields = Object.values(table.fields)
  const found = recordsOf(table).filter(
    (row) =>
      passesAll(base, table, row, filter) &&
      (words === '' || fields.some((field) => hasWords(base, table, row, field, words))),
  )
  const by = sorts.flatMap(({ field: id, down }) => {
    const field = table.fields[id]
    return field === undefined ? [] : [{ field, down }]
  })
  if (by.length === 0) return found
  const keyed = found.map((row) => ({
    row,
    keys: by.map(({ field }) => {
      const value = cell(base, table, row, field)
      return isList(field) || field.kind === 'signature' ? textOf(base, field, value, table) || undefined : value
    }),
  }))
  keyed.sort((a, b) => {
    for (const [at, { field, down }] of by.entries()) {
      const left = a.keys[at],
        right = b.keys[at]
      // Blanks come last both ways.
      if (left === undefined || right === undefined) {
        if (left === right) continue
        return left === undefined ? 1 : -1
      }
      const compared = order(field, left, right)
      if (compared !== 0) return down ? -compared : compared
    }
    return 0
  })
  return keyed.map(({ row }) => row)
}

export interface Group {
  /** What the records share: an option or record ID, or the value itself. Empty for blanks. */
  readonly key: string
  readonly name: string
  readonly rows: readonly Row[]
}
/** Splits records by a field. A record with several options or links is in each of those groups. */
export function groups(base: Base, table: Table, rows: readonly Row[], field: Field, down = false): readonly Group[] {
  const found = new Map<string, { readonly key: string; readonly name: string; value: Cell; rows: Row[] }>()
  const start = (key: string, name: string, value: Cell) => {
    const group = { key, name, value, rows: [] as Row[] }
    found.set(key, group)
    return group
  }
  const hasOptions = field.kind === 'choice' || field.kind === 'choices'
  if (hasOptions) for (const { id, name } of field.options) start(id, name, id)
  for (const row of rows) {
    const kept = cell(base, table, row, field),
      // No two are drawn the same.
      value = field.kind === 'signature' && kept !== undefined ? 'Signed' : kept
    // A lookup can have the same value twice.
    for (const one of Array.isArray(value) ? new Set(value as readonly string[]) : [value]) {
      const isDay = isDate(field) && one !== undefined,
        key = one === undefined ? '' : isDay ? String(one).slice(0, 10) : String(one)
      const group =
        found.get(key) ??
        start(
          key,
          one === undefined ? '' : isDay ? key : textOf(base, field, Array.isArray(value) ? [String(one)] : one, table),
          isDay ? key : one,
        )
      group.rows.push(row)
    }
  }
  const blank = found.get(''),
    filled = [...found.values()].filter((group) => group !== blank)
  // Records and people come in the order of their names, not of their IDs.
  if (field.kind === 'link' || field.kind === 'person') filled.sort((a, b) => collator.compare(a.name, b.name))
  else if (!hasOptions) filled.sort((a, b) => order(field, a.value, b.value))
  if (down) filled.reverse()
  // Blanks come last both ways.
  return (blank === undefined ? filled : [...filled, blank]).map(({ key, name, rows }) => ({ key, name, rows }))
}
export interface Branch extends Group {
  readonly field: Field
  /** The keys of the groups down to this one, as one text that no other group has. */
  readonly path: string
  readonly inside: readonly Branch[]
}
/** Groups in groups. Options that no record has show only on the outside, and only if they are wanted. */
export function branches(
  base: Base,
  table: Table,
  rows: readonly Row[],
  [first, ...rest]: readonly Sort[],
  withEmpty = false,
  above = '',
): readonly Branch[] {
  const field = first === undefined ? undefined : table.fields[first.field]
  if (first === undefined || field === undefined) return []
  return groups(base, table, rows, field, first.down)
    .filter((group) => withEmpty || group.rows.length > 0)
    .map((group) => {
      const path = `${above}${group.key.length}:${group.key}`
      return { ...group, field, path, inside: branches(base, table, group.rows, rest, false, path) }
    })
}
/** Counts records, or adds up one of their fields. Undefined when there is nothing to take it from. */
export function measured(
  base: Base,
  table: Table,
  rows: readonly Row[],
  { how, field: id }: Measure,
): number | string | undefined {
  const field = id === undefined ? undefined : table.fields[id]
  if (how === 'count' || field === undefined) return rows.length
  return gather(
    rows.map((row) => cell(base, table, row, field)),
    how,
  )
}
export function measuredText(table: Table, { how, field: id }: Measure, value: number | string | undefined): string {
  const field = id === undefined ? undefined : table.fields[id]
  if (value === undefined) return ''
  return typeof value !== 'number'
    ? value
    : how !== 'count' && field?.kind === 'number'
      ? numberText(value, field)
      : how !== 'count' && field?.kind === 'duration'
        ? exactDuration(value)
        : String(Number.parseFloat(value.toFixed(2)))
}
