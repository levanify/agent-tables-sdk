import type { Period } from './model.ts'

const long = 86_400_000
const dayOf = (date: Date): string => date.toISOString().slice(0, 10)
const months: Readonly<Partial<Record<Period, number>>> = { month: 1, quarter: 3, year: 12 }

/** The first day of the period that a day is in. Weeks start on Monday. */
export function startOf(day: string, every: Period): string {
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return day
  const size = months[every]
  if (size !== undefined)
    return dayOf(new Date(Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / size) * size, 1)))
  return every === 'day' ? dayOf(date) : dayOf(new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * long))
}
/** The first day of a period some periods later, or earlier. */
export function shifted(start: string, every: Period, by: number): string {
  const date = new Date(`${start}T00:00:00Z`),
    size = months[every]
  return size === undefined
    ? dayOf(new Date(date.getTime() + by * (every === 'week' ? 7 : 1) * long))
    : dayOf(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + by * size, 1)))
}
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function periodName(start: string, every: Period): string {
  const year = start.slice(0, 4),
    month = Number(start.slice(5, 7))
  switch (every) {
    case 'day':
      return start
    case 'week':
      return `Week of ${start}`
    case 'month':
      return `${monthNames[month - 1]} ${year}`
    case 'quarter':
      return `Q${Math.ceil(month / 3)} ${year}`
    case 'year':
      return year
  }
}
