import { expect, test } from 'vitest'
import { attempt, made, tableNamed } from './base.testing.ts'
import { guessKind, readCsv, tableFromCsv, writeCsv } from './csv.ts'
import { columnsFor, importInto } from './import.ts'
import { type Base, emptyBase, fieldsOf, recordsOf } from './model.ts'
import { isRefusal, type Refusal } from './refusal.ts'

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
test('a decimal comma is one, and a comma between thousands is not', () => {
  for (const [text, number] of [
    ['12.50', 12.5],
    ['12,50', 12.5],
    ['99,5', 99.5],
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1.234.567', 1234567],
    ['1.234.567,8', 1234567.8],
    ['1,234,567', 1234567],
    ['12,34,567.5', 1234567.5],
    ['1 234,5', 1234.5],
    ['0,125', 0.125],
    ['-1234,567', -1234.567],
    ['12,5%', 0.125],
    ['1.5e-3', 0.0015],
    // These two can be read both ways. Here a comma stands between thousands, as numbers are shown.
    ['1,250', 1250],
    ['1.250', 1.25],
  ] as const)
    expect([text, written('Price', text)]).toEqual([text, number])
  for (const text of ['1.2.3', '1,2.3,4', '12.34,5', ',', 'twelve'])
    expect(written('Price', text)).toContain('Price needs a number')
})
test('a column of a file has one way to write decimals', () => {
  expect(into('Name;Price\nAda;12,50\nBob;1,250\nCy;1.250\n', 'Price').kept).toEqual([12.5, 1.25, 1250])
  expect(into('Name,Price\nAda,12.50\nBob,"1,250"\nCy,1.250\n', 'Price').kept).toEqual([12.5, 1250, 1.25])
  expect(into('Name;Price\nAda;1,250\nBob;3,250\n', 'Price').kept).toEqual([1250, 3250])
})
test('a time with an offset is that moment on the clocks of the base', () => {
  const singapore = made(prices, { edit: 'setTimeZone', zone: 'Asia/Singapore' })
  for (const [text, utc, there] of [
    ['2026-01-31T09:30', '2026-01-31T09:30', '2026-01-31T09:30'],
    ['2026-01-31T23:30:15Z', '2026-01-31T23:30', '2026-02-01T07:30'],
    ['2026-01-31 23:30:15.250+08:00', '2026-01-31T15:30', '2026-01-31T23:30'],
    ['2026-01-31T23:30-0230', '2026-02-01T02:00', '2026-02-01T10:00'],
  ] as const)
    expect([text, written('When', text), written('When', text, singapore)]).toEqual([text, utc, there])
  const file = 'Name,When\nAda,2026-01-31T23:30:15Z\nBob,2026-01-31T23:30:15+08:00\n'
  expect(brought(file).rows.map(([, when]) => when)).toEqual(['2026-01-31T23:30', '2026-01-31T15:30'])
  expect(into(file, 'When', singapore).kept).toEqual(['2026-02-01T07:30', '2026-01-31T23:30'])
})
test('a day alone stays the day that was written', () => {
  const base = made(prices, { edit: 'addField', table: 'Prices', field: { name: 'Day', kind: 'date' } })
  expect(written('Day', '2026-01-31T23:30:00-08:00', base)).toBe('2026-01-31')
})
test('a day or an hour that there is not is refused', () => {
  for (const text of [
    '2026-02-30T10:00',
    '2026-02-30',
    '2026-01-31T25:00',
    '2026-01-31T10:61',
    '2026-01-31T10:00+25:00',
  ])
    expect(written('When', text)).toContain('When needs a date and time')
  expect(brought('Name,Start\nAda,2026-02-30T10:00\n')).toEqual({
    kinds: ['text', 'text'],
    rows: [['Ada', '2026-02-30T10:00']],
  })
})
test('a file from here comes back as it was, and no spreadsheet runs a text in it', () => {
  const names = ['- milk', '=1+1', '@ann', '+ more', "'quoted", "'=1+1", "''- milk", '+65 1234 5678', '-', '\tfar'],
    base = made(prices, { edit: 'addRecords', table: 'Prices', records: names.map((Name) => ({ values: { Name } })) }),
    csv = writeCsv(base, tableNamed(base, 'Prices'), recordsOf(tableNamed(base, 'Prices')))
  expect(readCsv(csv).map(([name]) => name)).toEqual(['Name', ...names])
  expect(csv.match(/^"?[=@\t]|^"?[+-](?![\d\s().-]+,)/gm)).toBe(null)
  expect(into(csv, 'Name', base).kept).toEqual([...names, ...names])
})
test('what is pasted keeps a quote in front, because nothing was put there', () => {
  expect(readCsv("'- milk\t'=1+1", '\t')).toEqual([["'- milk", "'=1+1"]])
})
