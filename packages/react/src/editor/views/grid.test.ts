import {
  type Base,
  branches,
  canWrite,
  cell,
  emptyBase,
  type Field,
  fieldsOf,
  idsFrom,
  isRefusal,
  type RawEdit,
  recordsOf,
  request,
  type Table,
  textOf,
} from '@agent-tables/engine'
import { describe, expect, test } from 'vitest'
import { continued, fillBox, fillEdits } from './fill.ts'
import { columnsOf, lineAt, linesOf, pathsOf, topsOf } from './lines.ts'

function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const done = request(base, edits, { id: idsFrom('grid'), by: 'u', byName: 'U', isOwner: true, now: '' }, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const start = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_a',
    name: 'A',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'One', kind: 'number' },
      { name: 'Two', kind: 'number' },
      { name: 'Three', kind: 'number' },
      { name: 'Day', kind: 'date' },
      { name: 'Pick', kind: 'choice', options: ['Red', 'Blue'] },
      { name: 'Stars', kind: 'rating' },
      { name: 'Twice', kind: 'formula', formula: '{One} * 2' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'A',
    records: [
      { id: 'r_1', values: { Name: 'a', One: 1, Two: 3, Day: '2026-01-30', Pick: 'Red', Stars: 4 } },
      { id: 'r_2', values: { Name: 'b', One: 2, Two: 5, Day: '2026-01-31', Pick: 'Blue', Stars: 5 } },
      { id: 'r_3', values: {} },
      { id: 'r_4', values: {} },
      { id: 'r_5', values: {} },
    ],
  },
)
const table = (base: Base): Table => base.tables.t_a as Table
const mayWrite = (of: Table, field: Field) => canWrite(start, of, field, 'editor')
const named = (name: string): Field => fieldsOf(table(start)).find((field) => field.name === name) as Field
const column = (base: Base, name: string) =>
  recordsOf(table(base)).map((row) => textOf(base, named(name), cell(base, table(base), row, named(name))))

describe('filling cells', () => {
  test.each([
    ['One', [1, 2], [3, 4, 5]],
    ['One', [0.1, 0.2], [0.3, 0.4, 0.5]],
    ['One', [10, 7, 4], [1, -2, -5]],
    ['One', [1, 2, 4], [1, 2, 4]],
    ['One', [7], [7, 7, 7]],
    ['One', [1, undefined], [1, undefined, 1]],
    ['Stars', [4, 5], [4, 5, 4]],
    ['Name', ['a', 'b'], ['a', 'b', 'a']],
    ['Day', ['2026-02-27', '2026-02-28'], ['2026-03-01', '2026-03-02', '2026-03-03']],
    ['Day', ['2026-01-05', '2026-01-12'], ['2026-01-19', '2026-01-26', '2026-02-02']],
    ['Day', ['2025-12-31', '2026-01-31'], ['2026-02-28', '2026-03-31', '2026-04-30']],
    ['Day', ['2024-06-01', '2025-06-01'], ['2026-06-01', '2027-06-01', '2028-06-01']],
    ['Day', ['2026-01-01T22:00', '2026-01-01T23:30'], ['2026-01-02T01:00', '2026-01-02T02:30', '2026-01-02T04:00']],
  ])('%s: %j goes on as %j', (name, values, next) => {
    expect(continued(named(name), values, 3)).toEqual(next)
  })
  test('down, each column goes on by itself, and worked-out fields are left alone', () => {
    const rows = recordsOf(table(start)),
      fields = ['Name', 'One', 'Day', 'Pick', 'Twice'].map(named),
      base = made(
        start,
        ...fillEdits(
          start,
          table(start),
          { rows: rows.slice(0, 2), fields },
          { rows: rows.slice(2), fields: [] },
          false,
          mayWrite,
        ),
      )
    expect(column(base, 'Name')).toEqual(['a', 'b', 'a', 'b', 'a'])
    expect(column(base, 'One')).toEqual(['1', '2', '3', '4', '5'])
    expect(column(base, 'Day').slice(2)).toEqual(['2026-02-01', '2026-02-02', '2026-02-03'])
    expect(column(base, 'Pick')).toEqual(['Red', 'Blue', 'Red', 'Blue', 'Red'])
    expect(column(base, 'Twice')).toEqual(['2', '4', '6', '8', '10'])
  })
  test('across, each record goes on by itself, and values fit the field they come to', () => {
    const rows = recordsOf(table(start)).slice(0, 2)
    const across = (from: string[], to: string[]) =>
      made(
        start,
        ...fillEdits(
          start,
          table(start),
          { rows, fields: from.map(named) },
          { rows: [], fields: to.map(named) },
          true,
          mayWrite,
        ),
      )
    expect(column(across(['One', 'Two'], ['Three']), 'Three').slice(0, 2)).toEqual(['5', '8'])
    expect(column(across(['Pick'], ['Name']), 'Name').slice(0, 2)).toEqual(['Red', 'Blue'])
    expect(column(across(['Day'], ['Name']), 'Name').slice(0, 2)).toEqual(['2026-01-30', '2026-01-31'])
  })
  test('many records fit in the edits that are allowed', () => {
    const rows = Array.from({ length: 12_000 }, (_, at) => ({ ...recordsOf(table(start))[0], id: `r_${at}` }) as never)
    const edits = fillEdits(
      start,
      table(start),
      { rows: rows.slice(0, 1), fields: [named('One')] },
      { rows, fields: [] },
      false,
      mayWrite,
    )
    expect(edits.map((edit) => (edit.records as unknown[]).length)).toEqual([5_000, 5_000, 1_999])
  })
  test('a drag fills one way: the one it goes furthest', () => {
    const range = { top: 2, bottom: 3, left: 1, right: 2 }
    expect(fillBox(range, { line: 6, column: 3 })).toEqual({ top: 4, bottom: 6, left: 1, right: 2, way: 'down' })
    expect(fillBox(range, { line: 0, column: 1 })).toEqual({ top: 0, bottom: 1, left: 1, right: 2, way: 'up' })
    expect(fillBox(range, { line: 3, column: 4 })).toEqual({ top: 2, bottom: 3, left: 3, right: 4, way: 'right' })
    expect(fillBox(range, { line: 3, column: 0 })).toEqual({ top: 2, bottom: 3, left: 0, right: 0, way: 'left' })
    expect(fillBox(range, { line: 3, column: 2 })).toBeUndefined()
  })
})

describe('lines and columns on the screen', () => {
  const rows = recordsOf(table(start)),
    groups = branches(
      start,
      table(start),
      rows,
      ['Pick', 'Stars'].map((name) => ({ field: named(name).id, down: false })),
    )
  const drawn = (shut: readonly string[]) =>
    linesOf(rows, groups, new Set(shut), true).map((line) =>
      line.kind === 'group' ? `${line.level}${line.group.name}` : line.kind === 'row' ? line.row.id : '+',
    )
  test('groups in groups open and close', () => {
    expect(drawn([])).toEqual([
      ...['0Red', '14', 'r_1', '+', '0Blue', '15', 'r_2', '+'],
      ...['0', '1', 'r_3', 'r_4', 'r_5', '+'],
    ])
    expect(drawn(pathsOf(groups))).toEqual(['0Red', '0Blue', '0'])
    expect(drawn([groups[0]?.inside[0]?.path ?? ''])).toEqual(['0Red', '14', ...drawn([]).slice(4)])
  })
  test('only records are higher, and a height finds its line', () => {
    const lines = linesOf(rows, groups, new Set(), false),
      tops = topsOf(lines, 128)
    expect([...tops]).toEqual([0, 34, 68, 196, 230, 264, 392, 426, 460, 588, 716, 844])
    expect([-50, 0, 67, 68, 195, 196, 9_999].map((y) => lineAt(tops, y))).toEqual([0, 0, 1, 2, 2, 3, 10])
    expect(lineAt(topsOf([], 34), 100)).toBe(0)
  })
  test('columns that stay are always there, and fewer stay on a small screen', () => {
    const widths = Array.from({ length: 100 }, () => 100)
    const at = (frozen: number, left: number, room: number) => columnsOf(widths, frozen, left, room)
    expect(at(1, 0, 1_000)).toMatchObject({ still: 1, from: 1, before: 0 })
    expect(at(3, 5_000, 1_000)).toMatchObject({ still: 3, from: 50, before: 4_700 })
    expect(at(3, 5_000, 1_000).to).toBeLessThan(70)
    expect(at(0, 0, 1_000)).toMatchObject({ still: 0, from: 0 })
    expect(at(50, 0, 400).still).toBe(2)
    expect(at(2, 0, 100).still).toBe(1)
  })
})
