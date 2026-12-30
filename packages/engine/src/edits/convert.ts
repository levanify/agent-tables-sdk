import { isByAi } from '../ai.ts'
import { cell, lookOf, textOf } from '../cells.ts'
import { exactDuration } from '../durations.ts'
import { type Base, colors, type Field, recordsOf, type Table, type Value } from '../model.ts'
import { decimalSignOf } from '../numbers.ts'
import { isRefusal } from '../refusal.ts'
import type { Json } from '../tree.ts'
import { valueIn } from '../values.ts'
import { noteAi } from './ai.ts'
import type { Context, Puts } from './edit.ts'

/** A cell the way it can be read as another kind. */
function readAgain(base: Base, table: Table, old: Field, next: Field, value: Value): Json {
  if (old.kind === 'person' && next.kind === 'person')
    return Array.isArray(value) && !next.many ? value.slice(0, 1) : value
  if (typeof value !== 'number') return textOf(base, old, value, table)
  if (old.kind === 'rating' && next.kind === 'rating') return Math.min(value, next.most ?? 5)
  if (next.kind === 'number' || next.kind === 'duration' || next.kind === 'rating') return value
  if (lookOf(base, old, table).field.kind === 'duration') return exactDuration(value)
  return old.kind === 'counter' ? textOf(base, old, value) : String(value)
}
/** Reads what every record holds again as the new kind. What does not fit becomes blank. */
export function convert(puts: Puts, table: Table, old: Field, next: Field, context: Context): void {
  const { base } = puts
  let options = next.kind === 'choice' || next.kind === 'choices' ? next.options : []
  const make = (_field: Field, name: string): string | undefined => {
    if (options.length >= 200 || name === '') return undefined
    const known = options.find((option) => option.name.toLowerCase() === name.toLowerCase())
    if (known !== undefined) return known.id
    const id = context.id('o_')
    options = [
      ...options,
      { id, name: name.slice(0, 200), color: colors[(options.length + 1) % colors.length] ?? 'gray' },
    ]
    return id
  }
  const sign = decimalSignOf(recordsOf(table).map((row) => cell(base, table, row, old)))
  for (const row of recordsOf(table)) {
    const value = cell(base, table, row, old),
      read = value === undefined ? null : valueIn(base, next, readAgain(base, table, old, next, value), make, sign)
    puts.set(`tables/${table.id}/records/${row.id}/values/${next.id}`, isRefusal(read) ? null : read)
    if (isByAi(row, old.id)) noteAi(puts, table.id, row.id, next.id, isRefusal(read) ? null : read)
  }
  puts.set(
    `tables/${table.id}/fields/${next.id}`,
    next.kind === 'choice' || next.kind === 'choices' ? { ...next, options } : next,
  )
}
