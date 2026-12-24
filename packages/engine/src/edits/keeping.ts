import { wallTime } from '../days.ts'
import type { Field, Table, Value } from '../model.ts'
import { authorOf, peopleHere } from '../people.ts'
import type { Context, Puts } from './edit.ts'

const relativeDay = /^today(?:\s*([+-])\s*(\d{1,5}))?$/i
/** Reads "today" or "today+7" as a default for a date. */
export function dayAsked(value: unknown): string | undefined {
  const found = typeof value === 'string' ? relativeDay.exec(value.trim()) : null
  if (found === null) return undefined
  const [, sign, count] = found
  return sign === undefined || Number(count) === 0 ? 'today' : `today${sign}${Number(count)}`
}
function startOf(puts: Puts, field: Field, context: Context): Value | undefined {
  const value = 'default' in field ? field.default : undefined
  if (value === undefined) return undefined
  if (field.kind === 'date') {
    const found = relativeDay.exec(String(value))
    if (found === null) return value
    const days = Number(found[2] ?? 0) * (found[1] === '-' ? -1 : 1),
      day = new Date(wallTime(puts.base.zone, Date.parse(context.now)) + days * 86_400_000).toISOString().slice(0, 10)
    return field.time ? `${day}T00:00` : day
  }
  if (field.kind === 'choice') return field.options.some(({ id }) => id === value) ? value : undefined
  if (!Array.isArray(value)) return value
  const wanted = (value as readonly string[]).map((id) => (field.kind === 'person' && id === 'me' ? context.by : id)),
    // Somebody who has left gets no new work.
    known = field.kind === 'choices' ? field.options : field.kind === 'person' ? peopleHere(puts.base) : [],
    ids = [...new Set(wanted)].filter((id) => known.some((one) => one.id === id))
  return ids.length === 0 ? undefined : ids
}
/** What a new record has in the fields that nobody named. */
export const startsOf = (puts: Puts, table: Table, context: Context): readonly (readonly [string, Value])[] =>
  Object.values(table.fields).flatMap((field) => {
    const value = startOf(puts, field, context)
    return value === undefined ? [] : [[field.id, value] as const]
  })

/** Notes when these fields of a record changed, and by whom. */
export function noteChange(
  puts: Puts,
  table: Table,
  record: string,
  fields: readonly string[],
  context: Context,
): void {
  if (fields.length === 0) return
  const at = `tables/${table.id}/records/${record}`,
    note = { at: context.now, by: authorOf(puts.base, context) }
  puts.set(`${at}/changed`, note)
  const watched = Object.values(table.fields).flatMap((field) =>
    field.kind === 'changedAt' || field.kind === 'changedBy' ? (field.fields ?? []) : [],
  )
  const noted = fields.filter((id) => watched.includes(id))
  if (noted.length > 0)
    puts.set(`${at}/stamps`, {
      ...(puts.now(`${at}/stamps`) as object | null),
      ...Object.fromEntries(noted.map((id) => [id, note])),
    })
}
