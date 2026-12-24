/** Days are counted from 1970, so that adding them is plain arithmetic and no clock change matters. */
export const dayNumber = (day: string): number => Math.round(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / 86_400_000)
export const dayText = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10)
/** Monday is 0. */
export const weekday = (day: number): number => (((day + 3) % 7) + 7) % 7
/** The next working day on the way, or this one. */
export const toWork = (day: number, way: number): number =>
  weekday(day) < 5 ? day : way < 0 ? day - (weekday(day) - 4) : day + (7 - weekday(day))
/** Moves by working days, Monday to Friday. */
export function addWorkdays(day: number, by: number): number {
  let at = toWork(day, by)
  const weeks = Math.trunc(by / 5)
  at += weeks * 7
  for (let left = Math.abs(by % 5); left > 0; left--) at = toWork(at + Math.sign(by), by)
  return at
}
export function workdaysBetween(from: number, to: number): number {
  const way = Math.sign(to - from),
    start = toWork(from, way),
    end = toWork(to, way),
    weeks = Math.trunc((end - start) / 7)
  let count = weeks * 5
  for (let at = start + weeks * 7; at !== end && way !== 0; at = toWork(at + way, way)) count += way
  return count
}

export const isTimed = (value: string): boolean => value.length > 10
/** Minutes from 1970. A day without a time begins at midnight. */
export const minuteOf = (value: string): number =>
  isTimed(value) ? Date.parse(`${value.slice(0, 16)}Z`) / 60_000 : dayNumber(value) * 1_440
/** The same kind of date, some minutes later. A date without a time moves by whole days. */
export function shifted(value: string, by: number): string {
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
