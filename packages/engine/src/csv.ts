import { cell, lookOf, textOf } from './cells.ts'
import type { RawEdit } from './change.ts'
import { exactDuration } from './durations.ts'
import { type Base, type Field, fieldsOf, type Kind, type Row, type Table } from './model.ts'
import { pointOf } from './places.ts'
import { type Refusal, refuse } from './refusal.ts'
import { dateIn } from './values.ts'

/**
 * A spreadsheet would run text that starts like this as a formula, so it goes out behind a '. A text that has a '
 * there itself gets one more, so that each can be told from the other. Phone numbers are safe as they are.
 */
const isGuarded = (text: string): boolean => /^'*[=+\-@\t\r]/.test(text) && !/^'*[+-][\d\s().-]+$/.test(text)
const withoutGuard = (text: string): string => (text.startsWith("'") && isGuarded(text) ? text.slice(1) : text)

/**
 * Reads text with commas, semicolons or tabs. Text that somebody copied comes with its separator, and each cell of it
 * stays as it is.
 */
export const readCsv = (input: string, separator?: string): readonly (readonly string[])[] =>
  separator === undefined ? cellsIn(input).map((row) => row.map(withoutGuard)) : cellsIn(input, separator)
function cellsIn(input: string, separator?: string): readonly (readonly string[])[] {
  const text = input.replace(/^\uFEFF/, ''),
    [line = ''] = text.split('\n', 1)
  const count = (sign: string) => line.split(sign).length
  const sign = separator ?? ([',', ';', '\t'] as const).reduce((best, one) => (count(one) > count(best) ? one : best))
  const rows: string[][] = []
  let row: string[] = [],
    value = '',
    isQuoted = false
  const endRow = () => {
    row.push(value)
    if (row.some((one) => one !== '')) rows.push(row)
    row = []
    value = ''
  }
  for (let at = 0; at < text.length; at++) {
    const letter = text[at]
    if (isQuoted) {
      if (letter !== '"') value += letter
      else if (text[at + 1] === '"') {
        value += '"'
        at++
      } else isQuoted = false
    } else if (letter === '"' && value === '') isQuoted = true
    else if (letter === sign) {
      row.push(value)
      value = ''
    } else if (letter === '\n') endRow()
    else if (letter !== '\r' || text[at + 1] !== '\n') value += letter
  }
  if (value !== '' || row.length > 0) endRow()
  return rows
}
/** Something like 007 is a code, not a number, and so is one with more digits than a number keeps. */
const isNumber = (value: string): boolean =>
  /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(value) &&
  !/^-?0\d/.test(value) &&
  value.replaceAll(/\D/g, '').length <= 15
/** The kind that fits everything in a column. */
export function guessKind(values: readonly string[]): Kind {
  const filled = values.map((value) => value.trim()).filter((value) => value !== '')
  if (filled.length === 0) return 'text'
  const all = (test: (value: string) => boolean) => filled.every(test)
  if (all(isNumber)) return 'number'
  if (all((value) => dateIn(value, false) !== undefined)) return 'date'
  if (all((value) => /^(?:yes|no|true|false)$/i.test(value))) return 'checkbox'
  if (all((value) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) return 'email'
  if (all((value) => /^https?:\/\/\S+$/i.test(value))) return 'url'
  // Two whole numbers with a comma can mean anything.
  if (all((value) => pointOf(value) !== undefined && (value.match(/\d\.\d/g) ?? []).length > 1)) return 'location'
  if (filled.some((value) => value.length > 120 || value.includes('\n'))) return 'long'
  const different = new Set(filled.map((value) => value.toLowerCase())).size
  return different <= 12 && filled.length >= different * 3 ? 'choice' : 'text'
}
export const batch = 1_000
export const mostColumns = 100
/** A cell of a file. A spreadsheet knows numbers and checks, a text file has only text. Dates are text. */
export type Input = string | number | boolean
/** Some programs write a space, or a tab, where a cell has nothing. */
export const isBlank = (input: Input): boolean => typeof input === 'string' && input.trim() === ''
/** The headings of a file as names for fields: never blank, and each one once. */
export function headingsOf(first: readonly Input[], columns: number): readonly string[] {
  const names: string[] = []
  for (let at = 0; at < columns; at++) {
    const wanted =
      String(first[at] ?? '')
        .trim()
        .slice(0, 180) || `Column ${at + 1}`
    let name = wanted
    for (let count = 2; names.some((one) => one.toLowerCase() === name.toLowerCase()); count++)
      name = `${wanted} ${count}`
    names.push(name)
  }
  return names
}
/** The settings of a new field that fits a column. */
export function fieldFor(name: string, column: readonly Input[], isTyped: boolean, isFirst: boolean) {
  const values = column.map(String),
    filled = column.filter((value) => value !== '')
  const all = (type: 'number' | 'boolean') => filled.length > 0 && filled.every((value) => typeof value === type)
  let guessed: Kind = guessKind(values)
  if (all('number')) guessed = 'number'
  else if (all('boolean')) guessed = 'checkbox'
  // In a spreadsheet, digits that somebody kept as text are a code.
  else if (isTyped && guessed === 'number') guessed = 'text'
  const kind: Kind = isFirst && guessed !== 'number' ? 'text' : guessed
  if (kind === 'number') {
    const decimals = values
      .slice(0, 5_000)
      .reduce((most, value) => Math.max(most, value.split('.')[1]?.trim().length ?? 0), 0)
    return { name, kind, decimals: Math.min(8, decimals) }
  }
  return kind === 'date' ? { name, kind, time: values.some((value) => value.trim().length > 10) } : { name, kind }
}
/** The edits that make a new table from text, with the headings in the first line. */
export const tableFromCsv = (name: string, id: string, text: string): readonly RawEdit[] | Refusal =>
  tableFromRows(name, id, readCsv(text), false)
export function tableFromRows(
  name: string,
  id: string,
  [headings, ...rows]: readonly (readonly Input[])[],
  isTyped: boolean,
): readonly RawEdit[] | Refusal {
  if (headings === undefined) return refuse('invalid', 'There is nothing in this file')
  // A spreadsheet may have values under a heading that is blank.
  const columns = isTyped ? rows.reduce((most, row) => Math.max(most, row.length), headings.length) : headings.length
  if (columns > mostColumns) return refuse('too_large', `A file can have at most ${mostColumns} columns`)
  const names = headingsOf(headings, columns)
  const fields = names.map((name, at) =>
    fieldFor(
      name,
      rows.map((row) => row[at] ?? ''),
      isTyped,
      at === 0,
    ),
  )
  const records = rows.map((row) => ({
    values: Object.fromEntries(
      fields.flatMap(({ name, kind }, at) => {
        const value = row[at] ?? ''
        // An option can look like a number, but it is found by its name.
        return isBlank(value) ? [] : [[name, kind === 'number' || kind === 'checkbox' ? value : String(value)]]
      }),
    ),
  }))
  const edits: RawEdit[] = [{ edit: 'addTable', id, name, fields }]
  for (let at = 0; at < records.length; at += batch)
    edits.push({ edit: 'addRecords', table: id, records: records.slice(at, at + batch), newOptions: true })
  return edits
}

const texts: readonly Kind[] = [
  'text',
  'long',
  'email',
  'phone',
  'choice',
  'choices',
  'link',
  'files',
  'formula',
  'rollup',
  'madeBy',
  'person',
  'changedBy',
  'lookup',
  'barcode',
  'counter',
  'location',
  'match',
]
function quoted(field: Field, text: string): string {
  const safe = texts.includes(field.kind) && isGuarded(text) ? `'${text}` : text
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}
export function writeCsv(
  base: Base,
  table: Table,
  rows: readonly Row[],
  fields: readonly Field[] = fieldsOf(table),
): string {
  const heading = fields.map((field) => quoted({ ...field, kind: 'text' } as Field, field.name)).join(',')
  const lines = rows.map((row) =>
    fields
      .map((field) => {
        const value = cell(base, table, row, field)
        // Numbers go out as they are, so another program can read them. A length of time reads as 1:30.
        const isPlain = typeof value === 'number' && !(field.kind === 'counter' && field.prefix !== undefined)
        return quoted(
          field,
          !isPlain
            ? textOf(base, field, value, table)
            : lookOf(base, field, table).field.kind === 'duration'
              ? exactDuration(value)
              : String(value),
        )
      })
      .join(','),
  )
  return `${[heading, ...lines].join('\r\n')}\r\n`
}
