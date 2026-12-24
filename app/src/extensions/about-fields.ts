import {
  type Base,
  type Cell,
  cell,
  dayNumber,
  dayText,
  type Field,
  fieldsOf,
  measuredText,
  type Row,
  type Table,
  textOf,
} from '@agent-tables/engine'
import { language, say } from '@agent-tables/react'

export interface Odd {
  readonly record: string
  /** The value as it shows. */
  readonly value: string
  readonly why: string
}
export interface AboutField {
  readonly field: Field
  readonly filled: number
  readonly blank: number
  /** How many different values there are. */
  readonly different: number
  /** The smallest, the largest and the middle one, in words, or the most used values. */
  readonly facts: readonly string[]
  readonly odd: readonly Odd[]
}
/** Fewer values than this do not say what is usual. */
const enough = 8
const short = (value: string): string => (value.length > 60 ? `${value.slice(0, 60)}…` : value)

/** The value at a share of the way through sorted numbers. */
function at(sorted: readonly number[], share: number): number {
  const place = (sorted.length - 1) * share,
    low = sorted[Math.floor(place)] ?? 0,
    high = sorted[Math.ceil(place)] ?? low
  return low + (high - low) * (place - Math.floor(place))
}
interface Filled {
  readonly row: Row
  readonly value: Exclude<Cell, undefined>
  readonly text: string
}
/** Numbers and days that lie far from nearly all others: three times as far out as the middle half is wide. */
function farOut(filled: readonly Filled[], numberOf: (value: Cell) => number | undefined): readonly Odd[] {
  const numbers = filled.flatMap((one) => {
    const number = numberOf(one.value)
    return number === undefined ? [] : [{ ...one, number }]
  })
  if (numbers.length < enough) return []
  const sorted = numbers.map(({ number }) => number).sort((a, b) => a - b),
    [low, high] = [at(sorted, 0.25), at(sorted, 0.75)],
    room = (high - low) * 3
  if (room === 0) return []
  return numbers.flatMap(({ row, text, number }) =>
    number < low - room
      ? [{ record: row.id, value: short(text), why: say('far below the others') }]
      : number > high + room
        ? [{ record: row.id, value: short(text), why: say('far above the others') }]
        : [],
  )
}
/** Text that looks like a slip: spaces around it, or a word that is mostly written in another way. */
function slips(filled: readonly Filled[]): readonly Odd[] {
  const ways = new Map<string, Map<string, number>>()
  for (const { value } of filled) {
    if (typeof value !== 'string') continue
    const word = value.trim(),
      same = ways.get(word.toLowerCase()) ?? new Map<string, number>()
    ways.set(word.toLowerCase(), same.set(word, (same.get(word) ?? 0) + 1))
  }
  const usual = new Map([...ways].map(([word, same]) => [word, [...same].sort((a, b) => b[1] - a[1])[0]?.[0] ?? word]))
  return filled.flatMap(({ row, value }) => {
    if (typeof value !== 'string') return []
    const word = value.trim(),
      better = usual.get(word.toLowerCase())
    if (word !== value) return [{ record: row.id, value: short(value), why: say('has spaces around it') }]
    return better === undefined || better === word
      ? []
      : [{ record: row.id, value: short(value), why: say('mostly written “{text}”', { text: short(better) }) }]
  })
}
const isDate = (value: Cell): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
const count = (number: number): string => number.toLocaleString(language(), { maximumFractionDigits: 2 })

/** What is in one field of some records. */
function aboutField(base: Base, table: Table, rows: readonly Row[], field: Field): AboutField {
  const filled = rows.flatMap((row): Filled[] => {
    const value = cell(base, table, row, field)
    return value === undefined || value === false || (Array.isArray(value) && value.length === 0)
      ? []
      : [{ row, value, text: textOf(base, field, value, table) }]
  })
  const uses = new Map<string, number>()
  for (const { text } of filled) uses.set(text, (uses.get(text) ?? 0) + 1)
  const numbers = filled.flatMap(({ value }) => (typeof value === 'number' ? [value] : [])).sort((a, b) => a - b),
    days = filled.flatMap(({ value }) => (isDate(value) ? [dayNumber(value)] : [])).sort((a, b) => a - b),
    isDay = field.kind === 'date' || field.kind === 'madeAt' || field.kind === 'changedAt'
  const facts: string[] = [],
    said = (value: number) => textOf(base, field, value, table)
  if (numbers.length > 0 && field.kind !== 'counter') {
    const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length
    facts.push(say('From {from} to {to}', { from: said(numbers[0] ?? 0), to: said(numbers.at(-1) ?? 0) }))
    facts.push(
      say('The middle one is {middle}, the average {average}', {
        middle: said(at(numbers, 0.5)),
        average: measuredText(table, { how: 'average', field: field.id }, average),
      }),
    )
  } else if (isDay && days.length > 0)
    facts.push(say('From {from} to {to}', { from: dayText(days[0] ?? 0), to: dayText(days.at(-1) ?? 0) }))
  else {
    const most = [...uses].filter(([, times]) => times > 1).sort((a, b) => b[1] - a[1])
    if (most.length > 0)
      facts.push(
        say('Most used: {values}', {
          values: most
            .slice(0, 3)
            .map(([text, times]) => `${short(text)} (${count(times)})`)
            .join(', '),
        }),
      )
  }
  return {
    field,
    filled: filled.length,
    blank: rows.length - filled.length,
    different: uses.size,
    facts,
    odd:
      field.kind === 'text'
        ? slips(filled)
        : isDay
          ? farOut(filled, (value) => (isDate(value) ? dayNumber(value) : undefined))
          : field.kind === 'counter' || field.kind === 'rating'
            ? []
            : farOut(filled, (value) => (typeof value === 'number' ? value : undefined)),
  }
}
export const aboutFields = (base: Base, table: Table, rows: readonly Row[]): readonly AboutField[] =>
  fieldsOf(table).map((field) => aboutField(base, table, rows, field))
