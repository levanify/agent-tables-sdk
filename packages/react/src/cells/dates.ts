import type { FieldOf } from '@agent-tables/engine'
import { language } from '../words/say.ts'

function dayShown(day: string, look: FieldOf<'date'>['look']): string {
  const [year = '', month = '', date = ''] = day.split('-')
  switch (look) {
    case 'dmy':
      return `${date}/${month}/${year}`
    case 'mdy':
      return `${month}/${date}/${year}`
    case 'local':
      return new Date(Number(year), Number(month) - 1, Number(date)).toLocaleDateString(language(), {
        dateStyle: 'medium',
      })
    default:
      return day
  }
}
function timeShown(time: string, isHalf: boolean): string {
  const [hour = '', minute = ''] = time.split(':')
  return isHalf ? `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? 'am' : 'pm'}` : time
}
/** A date the way its field shows it. What is kept, searched and copied stays 2026-01-31. */
export function dateShown({ look, time, half = false }: FieldOf<'date'>, value: string): string {
  const day = dayShown(value.slice(0, 10), look)
  return time ? `${day} ${timeShown(value.slice(11, 16), half)}` : day
}
