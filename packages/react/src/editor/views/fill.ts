import {
  type Base,
  type Cell,
  cell,
  type Field,
  type Json,
  type RawEdit,
  type Row,
  type Table,
  textOf,
} from '@agent-tables/engine'
import type { MayWrite } from '../../cells/base-now.ts'
import { addMonths, dayNumber, dayText, onDay } from './days.ts'
import type { Box, Spot } from './lines.ts'

const minute = 60_000
const clean = (value: number) => Number.parseFloat(value.toPrecision(12))
/** The same step between all of them, if there is one. */
function stepOf(numbers: readonly number[]): number | undefined {
  const [first, second] = numbers
  if (first === undefined || second === undefined) return undefined
  const by = clean(second - first)
  return numbers.every((value, at) => at === 0 || clean(value - (numbers[at - 1] ?? 0)) === by) ? by : undefined
}
const dayOfMonth = (date: string) => Number(date.slice(8, 10))
const monthOf = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
/** What comes after these values: the next numbers or dates of a simple series, or else the same again. */
export function continued(field: Field, values: readonly Cell[], count: number): readonly Cell[] {
  const next = (make: (at: number) => Cell) => Array.from({ length: count }, (_, at) => make(at)),
    last = values.at(-1)
  const again = () => next((at) => values[at % values.length])
  if (typeof last === 'number' && field.kind !== 'rating') {
    const by = values.every((value) => typeof value === 'number') ? stepOf(values) : undefined
    return by === undefined ? again() : next((at) => clean(last + by * (at + 1)))
  }
  if (field.kind === 'date' && typeof last === 'string' && values.every((value) => typeof value === 'string')) {
    const months = stepOf(values.map(monthOf))
    if (
      months !== undefined &&
      months !== 0 &&
      values.every((value) => dayOfMonth(value) === dayOfMonth(last) && value.slice(10) === last.slice(10))
    )
      return next((at) => {
        const start = addMonths(dayNumber(last), months * (at + 1))
        // The 31st is the last day where a month has no 31st.
        return onDay(last, Math.min(start + dayOfMonth(last) - 1, addMonths(start, 1) - 1))
      })
    const withTime = last.length > 10,
      time = (value: string) => Date.parse(`${value.length > 10 ? value.slice(0, 16) : `${value}T00:00`}Z`) / minute,
      by = stepOf(values.map(time))
    if (by !== undefined)
      return next((at) => {
        const date = new Date((time(last) + by * (at + 1)) * minute).toISOString()
        return withTime ? date.slice(0, 16) : dayText(dayNumber(date))
      })
  }
  return again()
}

/** The cells that a drag from a range to a spot fills. It goes one way: the one it goes furthest. */
export function fillBox(range: Box, to: Spot): (Box & { readonly way: 'down' | 'up' | 'right' | 'left' }) | undefined {
  const far = {
      down: to.line - range.bottom,
      up: range.top - to.line,
      right: to.column - range.right,
      left: range.left - to.column,
    },
    most = Math.max(...Object.values(far))
  if (most <= 0) return undefined
  if (far.down === most) return { ...range, top: range.bottom + 1, bottom: to.line, way: 'down' }
  if (far.up === most) return { ...range, top: to.line, bottom: range.top - 1, way: 'up' }
  return far.right === most
    ? { ...range, left: range.right + 1, right: to.column, way: 'right' }
    : { ...range, left: to.column, right: range.left - 1, way: 'left' }
}

/** A value for a cell of another field: as it is where it fits, or else in words. */
function written(base: Base, table: Table, from: Field, to: Field, value: Cell): Json {
  if (value === undefined) return null
  const isSame =
    from.id === to.id ||
    (from.kind === to.kind &&
      from.kind !== 'choice' &&
      from.kind !== 'choices' &&
      !(from.kind === 'link' && to.kind === 'link' && from.table !== to.table))
  return isSame || (typeof value === 'number' && to.kind === 'number') ? value : textOf(base, from, value, table)
}
const atOnce = 5_000
/** Continues what is in some cells into others beside them. For up and left, both are given from the inside out. */
export function fillEdits(
  base: Base,
  table: Table,
  from: { readonly rows: readonly Row[]; readonly fields: readonly Field[] },
  to: { readonly rows: readonly Row[]; readonly fields: readonly Field[] },
  isAcross: boolean,
  mayWrite: MayWrite,
): readonly RawEdit[] {
  const filled = new Map<string, Record<string, Json>>()
  const put = (row: Row | undefined, field: Field | undefined, value: Json) => {
    if (row === undefined || field === undefined || !mayWrite(table, field)) return
    const values = filled.get(row.id) ?? {}
    values[field.id] = value
    filled.set(row.id, values)
  }
  if (isAcross)
    for (const row of from.rows) {
      const cells = from.fields.map((field) => cell(base, table, row, field)),
        isOneKind = from.fields.every(({ kind }) => kind === from.fields[0]?.kind),
        [first] = from.fields
      if (first === undefined) continue
      const next = isOneKind ? continued(first, cells, to.fields.length) : undefined
      for (const [at, field] of to.fields.entries()) {
        const source = from.fields[at % from.fields.length] ?? first
        put(row, field, written(base, table, source, field, next === undefined ? cells[at % cells.length] : next[at]))
      }
    }
  else {
    // A record in several groups can be there twice. What it had to start with counts.
    const sources = new Set(from.rows.map(({ id }) => id)),
      rows = to.rows.filter(({ id }) => !sources.has(id))
    for (const field of from.fields) {
      const next = continued(
        field,
        from.rows.map((row) => cell(base, table, row, field)),
        rows.length,
      )
      for (const [at, row] of rows.entries()) put(row, field, written(base, table, field, field, next[at]))
    }
  }
  const records = [...filled].map(([id, values]) => ({ id, values }))
  return Array.from({ length: Math.ceil(records.length / atOnce) }, (_, at) => ({
    edit: 'setValues',
    table: table.id,
    records: records.slice(at * atOnce, (at + 1) * atOnce),
    newOptions: true,
  }))
}
