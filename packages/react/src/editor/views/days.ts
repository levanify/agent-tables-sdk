import type { Base, Field, Row, Table } from '@agent-tables/engine'
import { cell } from '@agent-tables/engine'

const long = 86_400_000
/** Days are counted from 1970, so that adding them is plain arithmetic and no clock change matters. */
export const dayNumber = (day: string): number => Math.round(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / long)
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
export function dayIn(base: Base, table: Table, row: Row, field: Field | undefined): number | undefined {
  const value = field === undefined ? undefined : cell(base, table, row, field)
  return typeof value === 'string' ? dayNumber(value) : undefined
}
/** The same time on another day. */
export const moved = (value: unknown, day: number): string =>
  typeof value === 'string' && value.length > 10 ? `${dayText(day)}${value.slice(10, 16)}` : dayText(day)
