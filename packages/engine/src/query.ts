import { type Cell, cell, gather, numberText, textOf } from './cells.ts'
import {
  type Base,
  type Field,
  type Filter,
  type Measure,
  type Row,
  type Rule,
  recordsOf,
  type Sort,
  type Table,
} from './model.ts'

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** Today, or a number of days from it: "today", "today+7", "today-30". */
export function dayOf(value: unknown): string | undefined {
  const found = typeof value === 'string' ? /^today(?:\s*([+-])\s*(\d{1,5}))?$/i.exec(value.trim()) : null
  if (found === null) return undefined
  const days = Number(found[2] ?? 0) * (found[1] === '-' ? -1 : 1)
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}
const isDate = (field: Field) => field.kind === 'date' || field.kind === 'madeAt'
function order(field: Field, a: Cell, b: Cell): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (field.kind === 'choice') {
    const at = (value: Cell) => field.options.findIndex(({ id }) => id === value)
    return at(a) - at(b)
  }
  if (isDate(field)) return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
  return collator.compare(String(a), String(b))
}
export function passes(base: Base, table: Table, row: Row, { field: id, test, value: wanted }: Rule): boolean {
  const field = table.fields[id]
  if (field === undefined) return true
  const now = cell(base, table, row, field)
  if (field.kind === 'checkbox') {
    const isOn = now === true
    return test === 'empty' ? !isOn : test === 'filled' ? isOn : (test === 'isNot') !== (isOn === (wanted === true))
  }
  if (test === 'empty') return now === undefined
  if (test === 'filled') return now !== undefined
  // A rule that is not finished yet lets everything pass.
  if (wanted === undefined || wanted === '' || (Array.isArray(wanted) && wanted.length === 0)) return true
  if (test === 'contains' || test === 'containsNot') {
    const has = textOf(base, field, now, table).toLowerCase().includes(String(wanted).toLowerCase())
    return has === (test === 'contains')
  }
  const list = Array.isArray(wanted) ? wanted : undefined
  if (test === 'anyOf') {
    const any = list ?? [String(wanted)]
    return Array.isArray(now) ? now.some((one) => any.includes(one)) : now !== undefined && any.includes(String(now))
  }
  if (Array.isArray(now)) {
    const all = list ?? [String(wanted)]
    return (now.length === all.length && all.every((one) => now.includes(one))) === (test === 'is')
  }
  const target = (isDate(field) ? dayOf(wanted) : undefined) ?? wanted
  // A day covers all its hours.
  const have = isDate(field) && String(target).length === 10 && now !== undefined ? String(now).slice(0, 10) : now
  if (test === 'is' || test === 'isNot') {
    const equal = typeof have === 'string' ? have.toLowerCase() === String(target).toLowerCase() : have === target
    return equal === (test === 'is')
  }
  if (have === undefined) return false
  const compared = order(field, have, target as Cell)
  switch (test) {
    case 'more':
      return compared > 0
    case 'less':
      return compared < 0
    case 'atLeast':
      return compared >= 0
    case 'atMost':
      return compared <= 0
  }
}
export function passesAll(base: Base, table: Table, row: Row, filter: Filter | undefined): boolean {
  if (filter === undefined || filter.rules.length === 0) return true
  return filter.match === 'all'
    ? filter.rules.every((rule) => passes(base, table, row, rule))
    : filter.rules.some((rule) => passes(base, table, row, rule))
}

export interface Query {
  readonly filter?: Filter | undefined
  readonly sorts?: readonly Sort[]
  readonly search?: string | undefined
}
export function query(base: Base, table: Table, { filter, sorts = [], search = '' }: Query): readonly Row[] {
  const words = search.trim().toLowerCase(),
    fields = Object.values(table.fields)
  const found = recordsOf(table).filter(
    (row) =>
      passesAll(base, table, row, filter) &&
      (words === '' ||
        fields.some((field) =>
          textOf(base, field, cell(base, table, row, field), table)
            .toLowerCase()
            .includes(words),
        )),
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
      return field.kind === 'link' || field.kind === 'choices' ? textOf(base, field, value) || undefined : value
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
export function groups(base: Base, table: Table, rows: readonly Row[], field: Field): readonly Group[] {
  const found = new Map<string, { name: string; rows: Row[] }>()
  const start = (key: string, name: string) => {
    const group = { name, rows: [] as Row[] }
    found.set(key, group)
    return group
  }
  if (field.kind === 'choice' || field.kind === 'choices') for (const { id, name } of field.options) start(id, name)
  const sorted =
    field.kind === 'choice' || field.kind === 'choices'
      ? rows
      : [...rows].sort((a, b) => {
          const left = cell(base, table, a, field),
            right = cell(base, table, b, field)
          return left === undefined || right === undefined
            ? Number(left === undefined) - Number(right === undefined)
            : order(field, left, right)
        })
  for (const row of sorted) {
    const value = cell(base, table, row, field)
    for (const one of Array.isArray(value) ? (value as readonly string[]) : [value]) {
      const isDay = isDate(field) && one !== undefined,
        key = one === undefined ? '' : isDay ? String(one).slice(0, 10) : String(one)
      const name =
        one === undefined ? '' : isDay ? key : textOf(base, field, Array.isArray(value) ? [String(one)] : one, table)
      const group = found.get(key) ?? start(key, name)
      group.rows.push(row)
    }
  }
  const blank = found.get('')
  if (blank !== undefined) {
    found.delete('')
    found.set('', blank)
  }
  return [...found].map(([key, { name, rows }]) => ({ key, name, rows }))
}
/** Counts records, or adds up one of their fields. */
export function measured(base: Base, table: Table, rows: readonly Row[], { how, field: id }: Measure): number | string {
  const field = id === undefined ? undefined : table.fields[id]
  if (how === 'count' || field === undefined) return rows.length
  return (
    gather(
      rows.map((row) => cell(base, table, row, field)),
      how,
    ) ?? 0
  )
}
export function measuredText(table: Table, { how, field: id }: Measure, value: number | string): string {
  const field = id === undefined ? undefined : table.fields[id]
  return typeof value !== 'number'
    ? value
    : how !== 'count' && field?.kind === 'number'
      ? numberText(value, field)
      : String(Number.parseFloat(value.toFixed(2)))
}
