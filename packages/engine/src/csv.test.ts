import { expect, test } from 'vitest'
import { guessKind, readCsv, tableFromCsv, writeCsv } from './csv.ts'
import { columnsFor, importInto } from './import.ts'
import { type Base, emptyBase, fieldsOf, recordsOf } from './model.ts'
import { isRefusal, type Refusal } from './refusal.ts'
import { attempt, made, tableNamed } from './testing.ts'

const good = <Value>(value: Value | Refusal): Value => {
  if (isRefusal(value)) throw new Error(value.message)
  return value
}
/** A file as a new table: the kind of each column, and what each record keeps. */
function brought(text: string, base: Base = emptyBase) {
  const table = tableNamed(made(base, ...good(tableFromCsv('File', 't_file', text))), 'File'),
    fields = fieldsOf(table)
  return {
    kinds: fields.map(({ kind }) => kind),
    rows: recordsOf(table).map(({ values }) => fields.map(({ id }) => values[id] ?? null)),
  }
}
const prices = made(emptyBase, {
  edit: 'addTable',
  name: 'Prices',
  fields: [
    { name: 'Name', kind: 'text' },
    { name: 'Price', kind: 'number', decimals: 2 },
    { name: 'When', kind: 'date', time: true },
  ],
})
/** What the records of Prices keep in a field after a file came in. */
function into(text: string, field: string, base: Base = prices) {
  const rows = readCsv(text),
    plan = good(importInto(base, 'Prices', rows, columnsFor(tableNamed(base, 'Prices'), rows[0] ?? []))),
    table = tableNamed(plan.edits.length === 0 ? base : made(base, ...plan.edits), 'Prices'),
    id = fieldsOf(table).find(({ name }) => name === field)?.id ?? ''
  return { kept: recordsOf(table).map(({ values }) => values[id] ?? null), problems: plan.problems }
}
/** What a field keeps of one value that somebody wrote. */
function written(field: string, value: string, base: Base = prices) {
  const done = attempt(base, { edit: 'addRecords', table: 'Prices', records: [{ values: { [field]: value } }] })
  if (isRefusal(done)) return done.message
  const table = tableNamed(done.base, 'Prices')
  return recordsOf(table).at(-1)?.values[fieldsOf(table).find(({ name }) => name === field)?.id ?? '']
}

test('a text that begins with a date is a text', () => {
  const log = '2026-01-31 09:30 called Bob'
  expect(brought(`Name,Log\nAda,${log}\nBob,2026-02-01 10:00 sent the offer\n`)).toMatchObject({
    kinds: ['text', 'text'],
    rows: [
      ['Ada', log],
      ['Bob', '2026-02-01 10:00 sent the offer'],
    ],
  })
  expect(written('When', log)).toContain('When needs a date and time')
})
test('numbers with more than 15 digits stay text, because a number would lose some', () => {
  expect(brought('Name,Card\nAda,4111111111111111119\n')).toEqual({
    kinds: ['text', 'text'],
    rows: [['Ada', '4111111111111111119']],
  })
  expect(guessKind(['123456789012345'])).toBe('number')
  expect(guessKind(['1234567890.12345'])).toBe('number')
  expect(guessKind(['1234567890.123456'])).toBe('text')
  // A field that is a number already cannot hold it, and says so.
  expect(into('Name,Price\nAda,4111111111111111119\n', 'Price')).toMatchObject({
    kept: [null],
    problems: [{ line: 2, field: 'Price' }],
  })
})
