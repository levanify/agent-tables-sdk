import { type Base, cell, dayNumber, type Row, type Table, type View } from '@agent-tables/engine'

const long = 86_400_000

export { dayNumber }
export const dayText = (day: number): string => new Date(day * long).toISOString().slice(0, 10)
/** Today where the person is. */
export function today(): number {
  const now = new Date()
  return Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / long)
}
/** Monday is 0. */
export const weekday = (day: number): number => (((day + 3) % 7) + 7) % 7
export const said = (day: number, how: Intl.DateTimeFormatOptions): string =>
  new Date(day * long).toLocaleDateString(undefined, { ...how, timeZone: 'UTC' })
export const monthStart = (day: number): number => dayNumber(`${dayText(day).slice(0, 7)}-01`)
export const addMonths = (day: number, months: number): number => {
  const date = new Date(monthStart(day) * long)
  return Math.round(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1) / long)
}
/** The next working day on the way, or this one. */
const toWork = (day: number, way: number): number =>
  weekday(day) < 5 ? day : way < 0 ? day - (weekday(day) - 4) : day + (7 - weekday(day))
/** Moves by working days, Monday to Friday. */
function addWorkdays(day: number, by: number): number {
  let at = toWork(day, by)
  const weeks = Math.trunc(by / 5)
  at += weeks * 7
  for (let left = Math.abs(by % 5); left > 0; left--) at = toWork(at + Math.sign(by), by)
  return at
}
function workdaysBetween(from: number, to: number): number {
  const way = Math.sign(to - from),
    start = toWork(from, way),
    end = toWork(to, way),
    weeks = Math.trunc((end - start) / 7)
  let count = weeks * 5
  for (let at = start + weeks * 7; at !== end && way !== 0; at = toWork(at + way, way)) count += way
  return count
}

const isTimed = (value: string): boolean => value.length > 10
const minuteOf = (value: string): number => Date.parse(`${value.slice(0, 16)}Z`) / 60_000
/** The same kind of date, some minutes later. A date without a time moves by whole days. */
function shifted(value: string, by: number): string {
  return isTimed(value)
    ? new Date((minuteOf(value) + by) * 60_000).toISOString().slice(0, 16)
    : dayText(dayNumber(value) + Math.round(by / 1_440))
}
export const onDay = (value: string, day: number): string => `${dayText(day)}${value.slice(10, 16)}`
export interface Dates {
  readonly start?: string | undefined
  readonly end?: string | undefined
}
export type Part = 'all' | 'start' | 'end'
/** What the dates become when the whole of a bar, or one end of it, moves by some minutes. */
export function reshaped({ start, end }: Dates, part: Part, by: number, isWork = false): Dates {
  const from = start ?? end,
    to = end ?? start
  if (from === undefined || to === undefined) return {}
  const days = Math.round(by / 1_440),
    work = (value: string) => workdaysBetween(dayNumber(value), dayNumber(value) + days)
  if (part === 'all') {
    const count = isWork ? work(from) : 0
    const move = (value: string) => (isWork ? onDay(value, addWorkdays(dayNumber(value), count)) : shifted(value, by))
    return {
      ...(start === undefined ? {} : { start: move(start) }),
      ...(end === undefined ? {} : { end: move(end) }),
    }
  }
  const pull = (value: string) => (isWork ? onDay(value, toWork(dayNumber(value) + days, days)) : shifted(value, by))
  // An end that is pulled past the other one stops there.
  const isBefore = (a: string, b: string) => {
    const size = Math.min(a.length, b.length, 16)
    return a.slice(0, size) < b.slice(0, size)
  }
  if (part === 'end') {
    const next = pull(to)
    return { start: from, end: isBefore(next, from) ? from : next }
  }
  const next = pull(from)
  return { start: isBefore(to, next) ? to : next, end: to }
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
