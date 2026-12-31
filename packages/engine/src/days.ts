import { timeNow } from './clock.ts'
import { aheadOf } from './schedule.ts'

/** The day a week starts on: 1 is Monday, 0 is Sunday. "This week" and its like in filters go by it. */
const weekStart = 1

const units = ['week', 'month', 'year'] as const
const ways = { last: -1, this: 0, next: 1 } as const
/** Days that move along with today: one day, a whole week, month or year, or some days up to or from today. */
export type When =
  | { readonly kind: 'day'; readonly by: number }
  | { readonly kind: (typeof units)[number]; readonly by: -1 | 0 | 1 }
  | { readonly kind: 'past' | 'next'; readonly days: number }

/** Reads "today", "today+7", "tomorrow", "last month", "past 7 days" and their like. */
export function readWhen(value: unknown): When | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim().toLowerCase()
  if (text === 'tomorrow') return { kind: 'day', by: 1 }
  if (text === 'yesterday') return { kind: 'day', by: -1 }
  const day = /^today(?:\s*([+-])\s*(\d{1,5}))?$/.exec(text)
  if (day !== null) return { kind: 'day', by: Number(day[2] ?? 0) * (day[1] === '-' ? -1 : 1) }
  const [, way, unit] = /^(last|this|next)\s+(week|month|year)$/.exec(text) ?? []
  if (way !== undefined) return { kind: unit as (typeof units)[number], by: ways[way as keyof typeof ways] }
  const [, side, days] = /^(past|last|next)\s+(\d{1,5})\s+days?$/.exec(text) ?? []
  return side === undefined ? undefined : { kind: side === 'next' ? 'next' : 'past', days: Number(days) }
}

export interface Days {
  readonly from: string
  readonly to: string
}
const textOfDay = (time: number): string => new Date(time).toISOString().slice(0, 10)
/** The time on the clocks of a zone, written as if it were UTC. */
export const wallTime = (zone: string | undefined, moment: number): number => moment + aheadOf(zone, moment) * 60_000
const known = new Map<string, Days | undefined>()
/** The first and last day that is meant, in a time zone. The past and next days count today as well. */
export function daysOf(value: unknown, zone?: string): Days | undefined {
  if (typeof value !== 'string') return undefined
  // A filter asks the same for every record, so the answer is kept until the day is over.
  const now = wallTime(zone, timeNow()),
    key = `${Math.floor(now / 86_400_000)} ${value}`
  if (known.size > 1_000) known.clear()
  if (!known.has(key)) known.set(key, daysMeant(value, new Date(now)))
  return known.get(key)
}
function daysMeant(value: string, now: Date): Days | undefined {
  const when = readWhen(value)
  if (when === undefined) return undefined
  const [year, month, day] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()]
  const days = (from: number, to: number): Days => ({ from: textOfDay(from), to: textOfDay(to) })
  const near = (from: number, to: number) => days(Date.UTC(year, month, day + from), Date.UTC(year, month, day + to))
  switch (when.kind) {
    case 'day':
      return near(when.by, when.by)
    case 'week': {
      const first = when.by * 7 - ((now.getUTCDay() - weekStart + 7) % 7)
      return near(first, first + 6)
    }
    case 'month':
      return days(Date.UTC(year, month + when.by, 1), Date.UTC(year, month + when.by + 1, 0))
    case 'year':
      return days(Date.UTC(year + when.by, 0, 1), Date.UTC(year + when.by, 11, 31))
    case 'past':
      return near(-when.days, 0)
    case 'next':
      return near(0, when.days)
  }
}
/** The one day a workflow writes: "today", "today+7", "today-30". Other words stay the words they are. */
export const dayOf = (value: unknown, zone?: string): string | undefined =>
  typeof value === 'string' && /^\s*today/i.test(value) ? daysOf(value, zone)?.from : undefined
