import { daysOf, readWhen, type Value } from '@agent-tables/engine'
import { say } from '../words/say.ts'

const near = ['today', 'tomorrow', 'yesterday'] as const
const periods = [
  'this week',
  'last week',
  'next week',
  'this month',
  'last month',
  'next month',
  'this year',
  'last year',
  'next year',
] as const
/** The ways to say a day in a rule, as the list offers them. */
export type WhenKey =
  'date' | 'time' | (typeof near)[number] | (typeof periods)[number] | 'ago' | 'ahead' | 'past' | 'next'

export const whenGroups = (): readonly {
  readonly name: string
  readonly keys: readonly (readonly [WhenKey, string])[]
}[] => [
  {
    name: say('Days'),
    keys: [
      ['today', say('Today')],
      ['tomorrow', say('Tomorrow')],
      ['yesterday', say('Yesterday')],
      ['ago', say('Days ago')],
      ['ahead', say('Days ahead')],
    ],
  },
  {
    name: say('Weeks, months and years'),
    keys: [
      ['this week', say('This week')],
      ['last week', say('Last week')],
      ['next week', say('Next week')],
      ['this month', say('This month')],
      ['last month', say('Last month')],
      ['next month', say('Next month')],
      ['this year', say('This year')],
      ['last year', say('Last year')],
      ['next year', say('Next year')],
    ],
  },
  {
    name: say('Up to or from today'),
    keys: [
      ['past', say('Past days and today')],
      ['next', say('Today and next days')],
    ],
  },
]
export const isCounted = (key: WhenKey): boolean => key === 'ago' || key === 'ahead' || key === 'past' || key === 'next'

export interface Said {
  readonly key: WhenKey
  /** How many days, where the way counts them. */
  readonly days: number
}
/** Which way a rule says its day. */
export function saidIn(value: Value | undefined): Said {
  const text = String(value ?? '')
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, ' ')
  const plain = [...near, ...periods].find((one) => one === text),
    when = readWhen(text)
  if (plain !== undefined) return { key: plain, days: 7 }
  if (when?.kind === 'day') return { key: when.by < 0 ? 'ago' : 'ahead', days: Math.abs(when.by) }
  if (when?.kind === 'past' || when?.kind === 'next') return { key: when.kind, days: when.days }
  return { key: text.length > 10 ? 'time' : 'date', days: 7 }
}
/** The value that says it. A date starts as the day that was meant before. */
export function whenValue({ key, days }: Said, before?: Value): string {
  const count = Math.min(99_999, Math.max(0, Math.trunc(days) || 0))
  switch (key) {
    case 'date':
    case 'time': {
      const text = String(before ?? ''),
        day = daysOf(text)?.from ?? (/^\d{4}-\d{2}-\d{2}/.exec(text)?.[0] || daysOf('today')?.from) ?? ''
      return key === 'date' ? day : `${day}T00:00`
    }
    case 'ago':
      return `today-${count}`
    case 'ahead':
      return `today+${count}`
    case 'past':
    case 'next':
      return `${key} ${count} days`
    default:
      return key
  }
}
