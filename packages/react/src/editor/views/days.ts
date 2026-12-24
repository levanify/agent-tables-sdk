import {
  type Base,
  cell,
  dayNumber,
  dayText,
  isTimed,
  minuteOf,
  type Row,
  type Table,
  type View,
} from '@agent-tables/engine'
import { language } from '../../words/say.ts'

const long = 86_400_000

export { type Dates, dayNumber, dayText, onDay, type Part, reshaped, weekday } from '@agent-tables/engine'
/** Today where the person is. */
export function today(): number {
  const now = new Date()
  return Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / long)
}
export const said = (day: number, how: Intl.DateTimeFormatOptions): string =>
  new Date(day * long).toLocaleDateString(language(), { ...how, timeZone: 'UTC' })
export const monthStart = (day: number): number => dayNumber(`${dayText(day).slice(0, 7)}-01`)
export const addMonths = (day: number, months: number): number => {
  const date = new Date(monthStart(day) * long)
  return Math.round(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1) / long)
}
/** A record with dates, as a calendar shows it. */
export interface Span {
  readonly row: Row
  readonly first: number
  readonly last: number
  /** Minutes of the day. A record with a time that ends on another day has none. */
  readonly from: number | undefined
  readonly to: number
}
const anHour = 60
export function spansOf(
  base: Base,
  table: Table,
  { start, end }: View,
  rows: readonly Row[],
): { readonly spans: readonly Span[]; readonly undated: number } {
  const text = (row: Row, id: string | undefined) => {
    const field = table.fields[id ?? ''],
      value = field === undefined ? undefined : cell(base, table, row, field)
    return typeof value === 'string' && value !== '' ? value : undefined
  }
  const spans: Span[] = []
  for (const row of rows) {
    const begins = text(row, start) ?? text(row, end),
      ends = text(row, end) ?? begins
    if (begins === undefined || ends === undefined) continue
    const first = dayNumber(begins),
      last = Math.max(first, dayNumber(ends)),
      from = isTimed(begins) && first === last ? minuteOf(begins) - first * 1_440 : undefined,
      to = isTimed(ends) && from !== undefined ? minuteOf(ends) - last * 1_440 : 0
    spans.push({ row, first, last, from, to: from === undefined ? 0 : to > from ? to : Math.min(1_440, from + anHour) })
  }
  spans.sort(
    (a, b) => a.first - b.first || b.last - a.last || (a.from ?? -1) - (b.from ?? -1) || (a.row.id < b.row.id ? -1 : 1),
  )
  return { spans, undated: rows.length - spans.length }
}

/** The part of a span that shows between two days, and the line it is on. Those that meet are on other lines. */
export interface Piece<Item> {
  readonly item: Item
  readonly first: number
  readonly last: number
  readonly line: number
}
export function piecesOf<Item extends { readonly first: number; readonly last: number }>(
  spans: readonly Item[],
  from: number,
  to: number,
): readonly Piece<Item>[] {
  const ends: number[] = []
  return [...spans]
    .filter(({ first, last }) => last >= from && first <= to)
    .sort((a, b) => a.first - b.first)
    .map((item) => {
      const first = Math.max(item.first, from),
        last = Math.min(item.last, to),
        free = ends.findIndex((end) => end < first),
        line = free < 0 ? ends.length : free
      ends[line] = last
      return { item, first, last, line }
    })
}
/** Records of one day side by side where their times meet. */
export function besideOf(
  spans: readonly Span[],
): readonly { readonly span: Span; readonly column: number; readonly columns: number }[] {
  const timed = spans
      .flatMap((span) => (span.from === undefined ? [] : [{ span, from: span.from }]))
      .sort((a, b) => a.from - b.from),
    placed: { span: Span; column: number; columns: number }[] = []
  let group: typeof placed = [],
    ends: number[] = []
  const close = () => {
    for (const one of group) one.columns = ends.length
    placed.push(...group)
    group = []
    ends = []
  }
  for (const { span, from } of timed) {
    if (ends.every((end) => end <= from)) close()
    const free = ends.findIndex((end) => end <= from),
      column = free < 0 ? ends.length : free
    // Even a short one takes the height of a line of text.
    ends[column] = Math.max(span.to, from + 30)
    group.push({ span, column, columns: 1 })
  }
  close()
  return placed
}
