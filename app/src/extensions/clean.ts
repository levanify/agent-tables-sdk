import { type Field, fieldsOf, type RawEdit, type Row, type Table } from '@agent-tables/engine'
import { say } from '@agent-tables/react'

/** Each way to clean a text up, with the words for it. */
export const ways = () =>
  ({
    trim: say('Take away extra spaces'),
    sentence: say('Start with a capital'),
    title: say('Capital For Each Word'),
    upper: say('ALL CAPITALS'),
    lower: say('all small letters'),
  }) as const
export type CleanWay = keyof ReturnType<typeof ways>
export const separators = () =>
  ({
    ' ': say('a space'),
    ',': say('a comma'),
    ';': say('a semicolon'),
    '-': say('a dash'),
    '/': say('a slash'),
    '\n': say('a new line'),
  }) as const
export type Separator = keyof ReturnType<typeof separators>
/** A field never splits into more than this. What is left stays together in the last one. */
export const mostParts = 5
const mostAtOnce = 5_000

export function cleaned(text: string, way: CleanWay): string {
  if (way === 'upper') return text.toUpperCase()
  if (way === 'lower') return text.toLowerCase()
  // Lines stay, only the spaces in them go.
  if (way === 'trim')
    return text
      .split('\n')
      .map((line) => line.trim().replaceAll(/[^\S\n]+/g, ' '))
      .join('\n')
      .trim()
  if (way === 'title')
    return text
      .toLowerCase()
      .replaceAll(
        /(^|[\s\-/("“])(\p{L})/gu,
        (_all, before: string, letter: string) => `${before}${letter.toUpperCase()}`,
      )
  return text.toLowerCase().replace(/\p{L}/u, (letter) => letter.toUpperCase())
}
/** The fields with text that a person wrote. In rich text the signs for its shape could break. */
export const textFields = (table: Table): readonly Field[] =>
  fieldsOf(table).filter((field) => field.kind === 'text' || (field.kind === 'long' && field.rich !== true))

export interface Change {
  readonly record: string
  readonly before: string
  readonly after: string
}
const textIn = (row: Row, field: Field): string => {
  const value = row.values[field.id]
  return typeof value === 'string' ? value : ''
}
/** What would become of these records. The ones that stay as they are are left out. */
export const changesOf = (rows: readonly Row[], field: Field, way: CleanWay): readonly Change[] =>
  rows.flatMap((row) => {
    const before = textIn(row, field),
      after = cleaned(before, way)
    return before === after ? [] : [{ record: row.id, before, after }]
  })
interface Values {
  readonly id: string
  readonly values: Readonly<Record<string, string>>
}
const writing = (table: Table, records: readonly Values[]): readonly RawEdit[] =>
  Array.from({ length: Math.ceil(records.length / mostAtOnce) }, (_, at) => ({
    edit: 'setValues',
    table: table.id,
    records: records.slice(at * mostAtOnce, (at + 1) * mostAtOnce),
  }))
export const cleanEdits = (table: Table, field: Field, changes: readonly Change[]): readonly RawEdit[] =>
  writing(
    table,
    changes.map(({ record, after }) => ({ id: record, values: { [field.id]: after } })),
  )

export interface Split {
  /** The names of the fields it makes. */
  readonly names: readonly string[]
  readonly records: readonly { readonly record: string; readonly before: string; readonly parts: readonly string[] }[]
}
function partsOf(text: string, separator: Separator): readonly string[] {
  const parts = text
    .split(separator)
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return parts.length <= mostParts
    ? parts
    : [...parts.slice(0, mostParts - 1), parts.slice(mostParts - 1).join(separator === ' ' ? ' ' : `${separator} `)]
}
/** The text of a field in parts, or undefined if no record has the separator in it. */
export function splitOf(table: Table, rows: readonly Row[], field: Field, separator: Separator): Split | undefined {
  const records = rows.flatMap((row) => {
    const before = textIn(row, field),
      parts = partsOf(before, separator)
    return parts.length === 0 ? [] : [{ record: row.id, before, parts }]
  })
  const count = records.reduce((most, { parts }) => Math.max(most, parts.length), 0)
  if (count < 2) return undefined
  const taken = new Set(fieldsOf(table).map(({ name }) => name.toLowerCase())),
    names: string[] = []
  for (let number = 1; names.length < count; number++) {
    const name = `${field.name} ${number}`
    if (!taken.has(name.toLowerCase())) names.push(name)
  }
  return { names, records }
}
/** New fields for the parts. The field that is split stays as it is. */
export function splitEdits(table: Table, split: Split, newId: () => string): readonly RawEdit[] {
  const fields = split.names.map((name) => ({ id: `f_${newId()}`, name, kind: 'text' }))
  return [
    ...fields.map((field) => ({ edit: 'addField', table: table.id, field })),
    ...writing(
      table,
      split.records.map(({ record, parts }) => ({
        id: record,
        values: Object.fromEntries(parts.map((part, at) => [fields[at]?.id ?? '', part])),
      })),
    ),
  ]
}
