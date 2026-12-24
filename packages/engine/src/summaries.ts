import { type Cell, cell, gather, lookOf, numberText, textOf } from './cells.ts'
import { exactDuration } from './durations.ts'
import { type Base, type Field, howOf, type Row, type SummaryKind, showsEach, type Table, type View } from './model.ts'

const any = ['empty', 'filled', 'unique', 'percentEmpty', 'percentFilled', 'percentUnique'] as const,
  numbers = ['sum', 'average', 'median', 'min', 'max', 'range', 'deviation'] as const,
  days = ['earliest', 'latest'] as const,
  counts: readonly SummaryKind[] = ['empty', 'filled', 'unique', 'checked', 'unchecked']
/** The summaries that make sense for a field. */
export function summariesFor(base: Base, table: Table, field: Field): readonly SummaryKind[] {
  const { kind } = lookOf(base, field, table).field,
    how = howOf(field)
  // A lookup holds several values at once, whatever they are.
  if (showsEach(field) || how === 'list' || how === 'joined') return any
  if (kind === 'checkbox') return ['checked', 'unchecked', 'percentChecked']
  if (how !== undefined && how !== 'min' && how !== 'max') return [...any, ...numbers]
  switch (kind) {
    case 'number':
    case 'rating':
    case 'counter':
    case 'duration':
      return [...any, ...numbers]
    case 'date':
    case 'madeAt':
    case 'changedAt':
      return [...any, ...days, 'range']
    // Only its values tell what a formula makes.
    case 'formula':
    case 'rollup':
    case 'match':
      return [...any, ...numbers, ...days]
    default:
      return any
  }
}
/** The summary a view has for a field, if the field still is of a kind that fits. */
export function summaryIn(
  base: Base,
  table: Table,
  { summaries }: Pick<View, 'summaries'>,
  field: Field,
): SummaryKind | undefined {
  const kind = summaries?.[field.id]
  return kind !== undefined && summariesFor(base, table, field).includes(kind) ? kind : undefined
}

const exact = (value: number): number => Number.parseFloat(value.toPrecision(15))
/** What the records come to in one field. Undefined when there is nothing to take it from. Percents are parts of 1. */
export function summaryOf(
  base: Base,
  table: Table,
  rows: readonly Row[],
  field: Field,
  kind: SummaryKind,
): number | string | undefined {
  const cells = rows.map((row) => cell(base, table, row, field)),
    part = (count: number) => (cells.length === 0 ? undefined : count / cells.length)
  const checked = () => cells.filter((value) => value === true).length,
    filled = () => cells.filter((value) => value !== undefined),
    unique = () => new Set(filled().map((value) => (Array.isArray(value) ? value.join('\n') : value))).size,
    numbers = () => cells.filter((value) => typeof value === 'number'),
    dates = () => cells.filter((value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))
  switch (kind) {
    case 'empty':
      return cells.length - filled().length
    case 'filled':
      return filled().length
    case 'unique':
      return unique()
    case 'percentEmpty':
      return part(cells.length - filled().length)
    case 'percentFilled':
      return part(filled().length)
    case 'percentUnique':
      return part(unique())
    case 'checked':
      return checked()
    case 'unchecked':
      return cells.length - checked()
    case 'percentChecked':
      return part(checked())
    case 'sum':
    case 'average':
    case 'min':
    case 'max':
      return gather(numbers(), kind)
    case 'median': {
      const sorted = numbers().sort((a, b) => a - b),
        high = sorted[Math.floor(sorted.length / 2)],
        low = sorted[Math.ceil(sorted.length / 2) - 1]
      return high === undefined || low === undefined ? undefined : exact((low + high) / 2)
    }
    case 'range': {
      const low = gather(numbers(), 'min'),
        high = gather(numbers(), 'max')
      if (typeof low === 'number' && typeof high === 'number') return exact(high - low)
      const from = gather(dates(), 'min'),
        to = gather(dates(), 'max'),
        day = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000
      return typeof from === 'string' && typeof to === 'string' ? day(to) - day(from) : undefined
    }
    case 'deviation': {
      // Of a sample, as STDEV in a spreadsheet.
      const all = numbers(),
        middle = all.reduce((sum, value) => sum + value, 0) / all.length
      return all.length < 2
        ? undefined
        : exact(Math.sqrt(all.reduce((sum, value) => sum + (value - middle) ** 2, 0) / (all.length - 1)))
    }
    case 'earliest':
      return gather(dates(), 'min')
    case 'latest':
      return gather(dates(), 'max')
  }
}
/** A summary as it is shown: a total of prices is a price. */
export function summaryText(base: Base, table: Table, field: Field, kind: SummaryKind, value: Cell): string {
  if (typeof value !== 'number') return textOf(base, field, value, table)
  if (kind.startsWith('percent')) return `${Number.parseFloat((value * 100).toFixed(1))}%`
  const like = lookOf(base, field, table).field
  if (kind === 'range' && (like.kind === 'date' || like.kind === 'madeAt' || like.kind === 'changedAt'))
    return value === 1 ? '1 day' : `${value.toLocaleString('en-US')} days`
  if (!counts.includes(kind) && like.kind === 'duration') return exactDuration(value)
  if (counts.includes(kind) || like.kind !== 'number')
    return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  // An average of whole numbers seldom is one.
  const decimals = Number.isInteger(value) || kind === 'sum' ? like.decimals : Math.max(like.decimals, 2)
  return numberText(value, { ...like, decimals })
}
