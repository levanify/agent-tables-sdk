import { asText, type Plain } from './plain.ts'

/*
 * Dates are text: 2026-01-31, or 2026-01-31T09:30 with a time. A date that says no time zone counts as UTC, so
 * the page and the server get the same answer wherever they are.
 */
export const dayLong = 86_400_000
const minuteLong = 60_000

/** A moment, with the clock it was read from. */
export interface Moment {
  readonly time: number
  /** Minutes that its own clock is ahead of UTC. */
  readonly ahead: number
  readonly hasTime: boolean
}
const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/
const american =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)? ?(?:([ap])\.?m\.?)?)?$/i

const minutesOf = (zone: string | undefined): number => {
  const [, sign, hours, minutes] = /^([+-])(\d{2}):?(\d{2})$/.exec(zone ?? '') ?? []
  return (Number(hours ?? 0) * 60 + Number(minutes ?? 0)) * (sign === '-' ? -1 : 1)
}
/** The time in milliseconds, unless there is no such day or hour. Months count from 1. */
function timeOf(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ms = 0) {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  const isThere = date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  if (!isThere || hour > 23 || minute > 59 || second > 59) return undefined
  return date.setUTCHours(hour, minute, second, ms)
}
const hourOf = (hour: number, half: string | undefined): number =>
  half === undefined ? hour : (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0)

/** Reads a date however people write it. Null is blank, and undefined is not a date. */
export function momentOf(value: Plain | undefined): Moment | null | undefined {
  const text = asText(value).trim()
  if (text === '') return null
  if (text.length > 100) return undefined
  const [, day, clock, zone] = iso.exec(text) ?? []
  if (day !== undefined) {
    const ahead = minutesOf(zone),
      time = Date.parse(clock === undefined ? day : `${day}T${clock}Z`) - ahead * minuteLong
    return Number.isNaN(time) ? undefined : { time, ahead, hasTime: clock !== undefined }
  }
  const [slashed, month, date, year = '', hour, minute, second, half] = american.exec(text) ?? []
  if (slashed !== undefined) {
    const time = timeOf(
      yearOf(year),
      Number(month),
      Number(date),
      hourOf(Number(hour ?? 0), half),
      Number(minute ?? 0),
      Number(second ?? 0),
    )
    if (time !== undefined) return { time, ahead: 0, hasTime: hour !== undefined }
  }
  const [inUtc, asItSays] = [Date.parse(`${text} UTC`), Date.parse(text)],
    time = Number.isNaN(inUtc) ? asItSays : inUtc
  return Number.isNaN(time) ? undefined : { time, ahead: 0, hasTime: text.includes(':') }
}
const yearOf = (text: string): number => Number(text) + (text.length > 2 ? 0 : Number(text) < 50 ? 2000 : 1900)

const two = (number: number, size = 2): string => String(number).padStart(size, '0')
/** The text of a date as formulas keep it. */
export function dateText({ time, ahead, hasTime }: Moment): string | undefined {
  const date = new Date(time + ahead * minuteLong)
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) return undefined
  const text = date.toISOString()
  if (!hasTime) return text.slice(0, 10)
  return `${text.slice(0, date.getUTCSeconds() === 0 ? 16 : 19)}${ahead === 0 ? '' : zoneText(ahead, ':')}`
}
const zoneText = (ahead: number, between: string): string => {
  const size = Math.abs(ahead)
  return `${ahead < 0 ? '-' : '+'}${two(Math.floor(size / 60))}${between}${two(size % 60)}`
}

const zones = new Map<string, Intl.DateTimeFormat | undefined>()
/** Minutes that a time zone such as Asia/Singapore is ahead of UTC at a moment. */
export function aheadIn(zone: string, time: number): number | undefined {
  if (!zones.has(zone)) {
    if (zones.size > 700) zones.clear()
    let format: Intl.DateTimeFormat | undefined
    try {
      format = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      })
    } catch {
      // There is no such time zone.
    }
    zones.set(zone, format)
  }
  const format = zones.get(zone)
  if (format === undefined) return undefined
  const parts = new Map(format.formatToParts(time).map(({ type, value }) => [type, Number(value)])),
    part = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? 0
  const there = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
  return Math.round((there - time) / minuteLong)
}

const units = {
  ms: ['millisecond', 'milliseconds'],
  s: ['second', 'seconds'],
  m: ['minute', 'minutes'],
  h: ['hour', 'hours'],
  d: ['day', 'days'],
  w: ['week', 'weeks'],
  M: ['month', 'months'],
  Q: ['quarter', 'quarters'],
  y: ['year', 'years'],
} as const
export type Unit = keyof typeof units
export function unitOf(value: Plain | undefined): Unit | undefined {
  const text = asText(value).trim()
  return Object.hasOwn(units, text)
    ? (text as Unit)
    : (Object.keys(units) as Unit[]).find((unit) => (units[unit] as readonly string[]).includes(text.toLowerCase()))
}
export const unitNames = Object.values(units)
  .map(([, many]) => many)
  .join(', ')
const long: Readonly<Partial<Record<Unit, number>>> = {
  ms: 1,
  s: 1_000,
  m: minuteLong,
  h: 60 * minuteLong,
  d: dayLong,
  w: 7 * dayLong,
}
const months: Readonly<Partial<Record<Unit, number>>> = { M: 1, Q: 3, y: 12 }
const isShort = (unit: Unit): boolean => (long[unit] ?? dayLong) < dayLong

/** The 31st of a month and one month more is the last day of the next one. */
function addMonths(time: number, count: number): number {
  const date = new Date(time),
    day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + count)
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  return date.setUTCDate(Math.min(day, last))
}
export function addTo(moment: Moment, count: number, unit: Unit): Moment {
  const step = months[unit],
    size = long[unit] ?? 0
  // Half a day is not a thing to add to a calendar, but half an hour is.
  const time =
    step === undefined
      ? moment.time + (isShort(unit) ? count * size : Math.round((count * size) / dayLong) * dayLong)
      : addMonths(moment.time, Math.round(count * step))
  return { ...moment, time, hasTime: moment.hasTime || isShort(unit) }
}
/** How many whole units one moment is after another. */
export function between(to: number, from: number, unit: Unit): number {
  const step = months[unit]
  if (step === undefined) return Math.trunc((to - from) / (long[unit] ?? 1)) + 0
  const [end, start] = [new Date(to), new Date(from)]
  let count = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth()
  if (count > 0 && addMonths(from, count) > to) count--
  if (count < 0 && addMonths(from, count) < to) count++
  return Math.trunc(count / step) + 0
}
/** The first moment of the hour, day, week and so on that this one is in. */
export function startOf(time: number, unit: Unit): number {
  const date = new Date(time),
    step = months[unit]
  if (step !== undefined) return Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / step) * step, 1)
  if (unit === 'w') return startOf(time, 'd') - date.getUTCDay() * dayLong
  const size = long[unit] ?? 1
  return Math.floor(time / size) * size
}

/** Weeks start on Sunday or Monday. The first one has 1 January in it, or most of its days if it is ISO. */
function weekOf(time: number, start: 0 | 1, isIso = false): { readonly year: number; readonly week: number } {
  const first = startOf(time, 'd') - ((new Date(time).getUTCDay() - start + 7) % 7) * dayLong,
    // The year of a week is that of its Thursday if it is ISO, and of its last day if not.
    year = new Date(first + (isIso ? 3 : 6) * dayLong).getUTCFullYear(),
    opening = Date.UTC(year, 0, isIso ? 4 : 1),
    firstOfYear = opening - ((new Date(opening).getUTCDay() - start + 7) % 7) * dayLong
  return { year, week: Math.round((first - firstOfYear) / (7 * dayLong)) + 1 }
}
export const weekNumber = (time: number, start: 0 | 1): number => weekOf(time, start).week

// 1970-01-01 is a Thursday, so 3 days earlier is a Monday.
const workdaysBefore = (day: number): number => {
  const weeks = Math.floor((day + 3) / 7)
  return weeks * 5 + Math.min(5, day + 3 - weeks * 7)
}
const workday = (index: number): number => {
  const weeks = Math.floor(index / 5)
  return weeks * 7 + (index - weeks * 5) - 3
}
const isWorkday = (day: number): boolean => workdaysBefore(day + 1) > workdaysBefore(day)
/** Days are counted from 1970 here, and the days off are in order. */
export function addWorkdays(from: number, count: number, off: readonly number[]): number {
  if (count === 0) return from
  const isLater = count > 0
  let at = (isLater ? workdaysBefore(from + 1) - 1 : workdaysBefore(from)) + count
  for (const day of isLater ? off : off.toReversed())
    if (isWorkday(day) && (isLater ? day > from && day <= workday(at) : day < from && day >= workday(at)))
      at += Math.sign(count)
  return workday(at)
}
/** Both the first and the last day count. */
export function workdaysBetween(from: number, to: number, off: readonly number[]): number {
  const [start, end] = from <= to ? [from, to] : [to, from],
    all = workdaysBefore(end + 1) - workdaysBefore(start),
    free = off.filter((day) => day >= start && day <= end && isWorkday(day)).length
  return (all - free) * (from <= to ? 1 : -1) + 0
}

const monthNames = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const ready: Readonly<Record<string, string>> = {
  LT: 'h:mm A',
  LTS: 'h:mm:ss A',
  L: 'MM/DD/YYYY',
  l: 'M/D/YYYY',
  LL: 'MMMM D, YYYY',
  ll: 'MMM D, YYYY',
  LLL: 'MMMM D, YYYY h:mm A',
  lll: 'MMM D, YYYY h:mm A',
  LLLL: 'dddd, MMMM D, YYYY h:mm A',
  llll: 'ddd, MMM D, YYYY h:mm A',
}
const longestFormat = 200
const parts =
  /\[([^[\]]*)\]|LTS?|L{1,4}|l{1,4}|Mo|M{1,4}|Qo?|DDDo|Do|D{1,4}|do|d{1,4}|e|E|wo|ww?|Wo|WW?|YYYY|YY|gggg|gg|GGGG|GG|A|a|HH?|hh?|mm?|ss?|S{1,9}|ZZ?|X|x/g
const nth = (number: number): string => {
  const end = number % 100 > 10 && number % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][number % 10] ?? 'th')
  return `${number}${end}`
}
/** Writes a date in the form that DATETIME_FORMAT takes, such as D MMM YYYY. */
export function written(moment: Moment, format: string): string | undefined {
  if (format.length > longestFormat) return undefined
  const { time, ahead } = moment,
    date = new Date(time + ahead * minuteLong),
    wall = date.getTime()
  if (Number.isNaN(wall)) return undefined
  const year = date.getUTCFullYear(),
    month = date.getUTCMonth(),
    day = date.getUTCDate(),
    weekday = date.getUTCDay(),
    hour = date.getUTCHours(),
    dayOfYear = Math.round((startOf(wall, 'd') - Date.UTC(year, 0, 1)) / dayLong) + 1
  const say = (part: string, kept?: string): string => {
    if (kept !== undefined) return kept
    const whole = ready[part]
    if (whole !== undefined) return whole.replaceAll(parts, say)
    const week = /^[wg]/.test(part) ? weekOf(wall, 0) : weekOf(wall, 1, true)
    switch (part) {
      case 'M':
        return String(month + 1)
      case 'Mo':
        return nth(month + 1)
      case 'MM':
        return two(month + 1)
      case 'MMM':
        return (monthNames[month] ?? '').slice(0, 3)
      case 'MMMM':
        return monthNames[month] ?? ''
      case 'Q':
        return String(Math.floor(month / 3) + 1)
      case 'Qo':
        return nth(Math.floor(month / 3) + 1)
      case 'D':
        return String(day)
      case 'Do':
        return nth(day)
      case 'DD':
        return two(day)
      case 'DDD':
        return String(dayOfYear)
      case 'DDDo':
        return nth(dayOfYear)
      case 'DDDD':
        return two(dayOfYear, 3)
      case 'd':
      case 'e':
        return String(weekday)
      case 'do':
        return nth(weekday)
      case 'dd':
        return (dayNames[weekday] ?? '').slice(0, 2)
      case 'ddd':
        return (dayNames[weekday] ?? '').slice(0, 3)
      case 'dddd':
        return dayNames[weekday] ?? ''
      case 'E':
        return String(weekday || 7)
      case 'w':
      case 'W':
        return String(week.week)
      case 'wo':
      case 'Wo':
        return nth(week.week)
      case 'ww':
      case 'WW':
        return two(week.week)
      case 'YY':
        return two(year % 100)
      case 'YYYY':
        return two(year, 4)
      case 'gg':
      case 'GG':
        return two(week.year % 100)
      case 'gggg':
      case 'GGGG':
        return two(week.year, 4)
      case 'A':
        return hour < 12 ? 'AM' : 'PM'
      case 'a':
        return hour < 12 ? 'am' : 'pm'
      case 'H':
        return String(hour)
      case 'HH':
        return two(hour)
      case 'h':
        return String(hour % 12 || 12)
      case 'hh':
        return two(hour % 12 || 12)
      case 'm':
        return String(date.getUTCMinutes())
      case 'mm':
        return two(date.getUTCMinutes())
      case 's':
        return String(date.getUTCSeconds())
      case 'ss':
        return two(date.getUTCSeconds())
      case 'Z':
        return zoneText(ahead, ':')
      case 'ZZ':
        return zoneText(ahead, '')
      case 'X':
        return String(Math.floor(time / 1_000))
      case 'x':
        return String(time)
      default:
        // What is left are parts of a second: S, SS, SSS and longer.
        return two(date.getUTCMilliseconds(), 3).padEnd(part.length, '0').slice(0, part.length)
    }
  }
  return format.replaceAll(parts, say)
}

const numbered: Readonly<Record<string, readonly [part: string, digits: number]>> = {
  M: ['month', 2],
  Mo: ['month', 2],
  MM: ['month', 2],
  D: ['day', 2],
  Do: ['day', 2],
  DD: ['day', 2],
  YY: ['year', 4],
  YYYY: ['year', 4],
  H: ['hour', 2],
  HH: ['hour', 2],
  h: ['hour', 2],
  hh: ['hour', 2],
  m: ['minute', 2],
  mm: ['minute', 2],
  s: ['second', 2],
  ss: ['second', 2],
  X: ['seconds', 12],
  x: ['ms', 15],
}
/** Reads a date written in a form such as D MMM YYYY. What the text leaves out is taken from today. */
export function readAs(text: string, format: string, now: number): Moment | null | undefined {
  if (text.trim() === '') return null
  if (format.length > longestFormat || text.length > 1_000) return undefined
  const whole = format.replaceAll(parts, (part) => ready[part] ?? part),
    found = new Map<string, number>()
  let at = 0,
    half: string | undefined,
    ahead: number | undefined
  const take = (pattern: RegExp): string | undefined => {
    const [taken] = pattern.exec(text.slice(at, at + 20)) ?? []
    at += taken?.length ?? 0
    return taken
  }
  const between = (letters: string) => {
    for (const letter of letters)
      if (text[at] === letter || (!/[\p{L}\d]/u.test(letter) && !/[\p{L}\d]/u.test(text[at] ?? 'a'))) at++
  }
  let read = 0
  for (const { 0: part, 1: kept, index } of whole.matchAll(parts)) {
    between(whole.slice(read, index))
    read = index + part.length
    if (at >= text.length) break
    const number = numbered[part]
    if (kept !== undefined) between(kept)
    else if (number !== undefined) {
      const digits = take(new RegExp(`^\\d{1,${number[1]}}`))
      if (digits === undefined) return undefined
      found.set(number[0], number[0] === 'year' ? yearOf(digits) : Number(digits))
      if (part.endsWith('o')) take(/^(?:st|nd|rd|th)/i)
    } else if (part === 'MMM' || part === 'MMMM') {
      const name = take(/^[a-z]{3,9}/i)?.toLowerCase(),
        month = monthNames.findIndex((one) => name !== undefined && one.toLowerCase().startsWith(name))
      if (month < 0) return undefined
      found.set('month', month + 1)
    } else if (part === 'ddd' || part === 'dddd' || part === 'dd') take(/^[a-z]{2,9}/i)
    else if (part === 'A' || part === 'a') half = take(/^[ap]\.?m?\.?/i)?.[0]
    else if (part.startsWith('S')) {
      const digits = take(/^\d{1,9}/)
      if (digits === undefined) return undefined
      found.set('part', Math.floor(Number(`0.${digits}`) * 1_000))
    } else if (part === 'Z' || part === 'ZZ') {
      const zone = take(/^(?:Z|[+-]\d{2}:?\d{2})/)
      if (zone === undefined) return undefined
      ahead = minutesOf(zone)
    } else return undefined
  }
  if (found.size === 0) return undefined
  const since = found.has('ms') ? found.get('ms') : (found.get('seconds') ?? Number.NaN) * 1_000
  if (since !== undefined && !Number.isNaN(since)) return { time: since, ahead: 0, hasTime: true }
  const today = new Date(now),
    hasDay = found.has('year') || found.has('month') || found.has('day'),
    hour = found.get('hour')
  const time = timeOf(
    found.get('year') ?? today.getUTCFullYear(),
    found.get('month') ?? (hasDay && found.has('year') ? 1 : today.getUTCMonth() + 1),
    found.get('day') ?? (hasDay ? 1 : today.getUTCDate()),
    hourOf(hour ?? 0, half),
    found.get('minute') ?? 0,
    found.get('second') ?? 0,
    found.get('part') ?? 0,
  )
  return time === undefined
    ? undefined
    : { time: time - (ahead ?? 0) * minuteLong, ahead: 0, hasTime: hour !== undefined }
}

/** How far apart two moments are in words, such as 25 days. */
export function distance(from: number, to: number): string {
  const seconds = Math.round(Math.abs(to - from) / 1_000),
    minutes = Math.round(seconds / 60),
    hours = Math.round(seconds / 3_600),
    days = Math.round(seconds / 86_400),
    inMonths = Math.round(seconds / 86_400 / 30.436_875),
    years = Math.round(seconds / 86_400 / 365.2425)
  if (seconds < 45) return 'a few seconds'
  if (minutes < 45) return minutes <= 1 ? 'a minute' : `${minutes} minutes`
  if (hours < 22) return hours <= 1 ? 'an hour' : `${hours} hours`
  if (days < 26) return days <= 1 ? 'a day' : `${days} days`
  if (inMonths < 11) return inMonths <= 1 ? 'a month' : `${inMonths} months`
  return years <= 1 ? 'a year' : `${years} years`
}
