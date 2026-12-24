import { type Schedule, weekdays } from './model.ts'

const minute = 60_000,
  day = 86_400_000
const clocks = new Map<string, Intl.DateTimeFormat>()
function clockIn(zone: string): Intl.DateTimeFormat {
  let clock = clocks.get(zone)
  if (clock === undefined) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
    clocks.set(zone, clock)
  }
  return clock
}
export function isZone(zone: string): boolean {
  try {
    clockIn(zone)
    return true
  } catch {
    return false
  }
}
/** What the clocks of a zone show at a moment, to the minute, written as if they were in UTC. */
function shown(zone: string, moment: number): number {
  const parts = Object.fromEntries(
    clockIn(zone)
      .formatToParts(moment)
      .map(({ type, value }) => [type, Number(value)]),
  )
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0 } = parts
  return Date.UTC(year, month - 1, day, hour, minute)
}
const gaps = new Map<string, number>()
/** Minutes that a zone is ahead of UTC at a moment. Clocks change on a quarter of an hour, so that much is kept. */
export function aheadOf(zone: string | undefined, moment: number): number {
  if (zone === undefined || !Number.isFinite(moment) || !isZone(zone)) return 0
  const quarter = Math.floor(moment / (15 * minute)) * 15 * minute,
    key = `${zone} ${quarter}`
  let gap = gaps.get(key)
  if (gap === undefined) {
    if (gaps.size > 50_000) gaps.clear()
    gap = (shown(zone, quarter) - quarter) / minute
    gaps.set(key, gap)
  }
  return gap
}
/**
 * The moment when the clocks of a zone show this. A time that comes twice, when the clocks go back, is the
 * first of the two. One that is skipped when they go forward is as much later as the clocks jumped.
 */
function momentOf(zone: string, wall: number): number {
  const before = wall - (shown(zone, wall - day) - (wall - day)),
    after = wall - (shown(zone, wall + day) - (wall + day))
  const real = [before, after].filter((moment) => shown(zone, moment) === wall)
  return real.length === 0 ? before : Math.min(...real)
}
function falls(schedule: Schedule, date: Date): boolean {
  switch (schedule.every) {
    case 'week':
      return schedule.on.includes(weekdays[(date.getUTCDay() + 6) % 7] ?? 'mon')
    case 'month': {
      const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
      return date.getUTCDate() === Math.min(schedule.day, last)
    }
    default:
      return true
  }
}
/** When a schedule runs next, strictly after this moment. Undefined if it does not run again. */
export function nextAfter(schedule: Schedule, after: number): number | undefined {
  if (schedule.every === 'minutes') {
    const step = schedule.minutes * minute
    return (Math.floor(after / step) + 1) * step
  }
  const zone = isZone(schedule.zone) ? schedule.zone : 'UTC'
  if (schedule.every === 'hour') {
    // Not every zone is whole hours from UTC, and a clock change can be half an hour.
    let next = (Math.floor(after / minute) + 1) * minute
    while (new Date(shown(zone, next)).getUTCMinutes() !== schedule.minute) next += minute
    return next
  }
  const [hours = 0, minutes = 0] = schedule.at.split(':').map(Number),
    time = (hours * 60 + minutes) * minute
  if (schedule.every === 'once') {
    const moment = momentOf(zone, Date.parse(`${schedule.date}T00:00:00Z`) + time)
    return moment > after ? moment : undefined
  }
  // Each date gives one moment, so nothing runs twice however the clocks change.
  const today = Math.floor(shown(zone, after) / day) * day
  for (let date = today - day; date <= today + 32 * day; date += day) {
    if (!falls(schedule, new Date(date))) continue
    const moment = momentOf(zone, date + time)
    if (moment > after) return moment
  }
  return undefined
}
