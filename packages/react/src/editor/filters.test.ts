import {
  type Base,
  branches,
  canWrite,
  type Field,
  fieldsOf,
  isRefusal,
  query,
  type Table,
  type View,
} from '@agent-tables/engine'
import { describe, expect, test } from 'vitest'
import { MemoryBase } from '../memory-base.ts'
import { startValues, withTest } from './fields.ts'
import { foundIn, nextSpot, spotsOf } from './views/find.ts'
import { linesOf } from './views/lines.ts'
import { saidIn, whenValue } from './when.ts'

const rule = (field: string, test: string, value?: unknown) => ({
  field,
  test,
  ...(value === undefined ? {} : { value }),
})
const mayWrite = (base: Base) => (table: Table, field: Field) => canWrite(base, table, field, 'editor')
/** Tasks with this filter on their view. */
function tasks(filter: object | null) {
  const host = new MemoryBase()
  const done = host.edit([
    { edit: 'addTable', id: 't_people', name: 'People', fields: [{ name: 'Name', kind: 'text' }] },
    {
      edit: 'addRecords',
      table: 'People',
      records: [
        { id: 'r_ann', values: { Name: 'Ann' } },
        { id: 'r_ben', values: { Name: 'Ben' } },
      ],
    },
    {
      edit: 'addTable',
      id: 't_tasks',
      name: 'Tasks',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'State', kind: 'choice', options: ['Open', 'Done'] },
        { name: 'Tags', kind: 'choices', options: ['Red', 'Blue'] },
        { name: 'Due', kind: 'date' },
        { name: 'Who', kind: 'link', table: 'People' },
      ],
    },
    { edit: 'changeView', table: 'Tasks', view: 'All records', filter },
  ])
  if (isRefusal(done)) throw new Error(done.message)
  return host
}
const parts = (base: Base): { table: Table; view: View } => {
  const table = base.tables['t_tasks'],
    view = Object.values(table?.views ?? {})[0]
  if (table === undefined || view === undefined) throw new Error('No table')
  return { table, view }
}

describe('a new record starts with what the filter needs', () => {
  test.each<[string, object, boolean]>([
    [
      'choices and links',
      {
        rules: [
          rule('State', 'anyOf', ['Done', 'Open']),
          rule('Tags', 'allOf', ['Red', 'Blue']),
          rule('Who', 'anyOf', ['Ann']),
        ],
      },
      true,
    ],
    ['two rules about one field', { rules: [rule('Tags', 'allOf', ['Red']), rule('Tags', 'anyOf', ['Blue'])] }, true],
    ['a day that moves along', { rules: [rule('Due', 'is', 'tomorrow')] }, true],
    [
      'groups that all have to pass',
      {
        groups: [
          { rules: [rule('State', 'is', 'Open')], groups: [{ match: 'any', rules: [rule('Name', 'is', 'Call')] }] },
        ],
      },
      true,
    ],
    [
      'one of several ways in is left to the person',
      { match: 'any', rules: [rule('State', 'is', 'Open')], groups: [{ rules: [rule('Name', 'is', 'Call')] }] },
      false,
    ],
    ['a whole week is left to the person', { rules: [rule('Due', 'is', 'this week')] }, false],
  ])('%s', (_, filter, shows) => {
    const host = tasks(filter),
      { base } = host.view(),
      { table, view } = parts(base)
    const values = startValues(table, view, base, mayWrite(base))
    expect(Object.keys(values).length > 0).toBe(shows)
    expect(host.edit([{ edit: 'addRecords', table: 'Tasks', records: [{ values }] }])).toBeUndefined()
    const after = parts(host.view().base)
    expect(query(host.view().base, after.table, { filter: after.view.filter })).toHaveLength(shows ? 1 : 0)
  })
  test('a record that is gone does not stop it', () => {
    const host = tasks({ rules: [rule('Who', 'allOf', ['Ann', 'Ben'])] })
    host.edit([{ edit: 'deleteRecords', table: 'People', records: ['r_ann'] }])
    const { base } = host.view(),
      { table, view } = parts(base)
    expect(Object.values(startValues(table, view, base, mayWrite(base)))).toEqual([['r_ben']])
  })
})

test('another test keeps what was written where it still makes sense', () => {
  const { table } = parts(tasks(null).view().base)
  const [, state, tags, due] = fieldsOf(table)
  if (state === undefined || tags === undefined || due === undefined) throw new Error('No fields')
  const about = (field: string, test: 'is' | 'anyOf' | 'between', value: string | string[]) => ({ field, test, value })
  expect(withTest(state, about(state.id, 'is', 'o_a'), 'anyOf').value).toEqual(['o_a'])
  expect(withTest(state, about(state.id, 'anyOf', ['o_a', 'o_b']), 'isNot').value).toBe('o_a')
  expect(withTest(tags, about(tags.id, 'anyOf', ['o_a']), 'allOf').value).toEqual(['o_a'])
  expect(withTest(state, about(state.id, 'is', 'o_a'), 'empty')).toEqual({ field: state.id, test: 'empty' })
  expect(withTest(due, { ...about(due.id, 'between', 'today'), to: 'next week' }, 'more')).toEqual(
    about(due.id, 'more' as 'is', 'today'),
  )
})

test('every way to say a day is written and read back', () => {
  for (const key of ['today', 'tomorrow', 'last week', 'next year'] as const) {
    expect(whenValue({ key, days: 7 })).toBe(key)
    expect(saidIn(key).key).toBe(key)
  }
  for (const key of ['ago', 'ahead', 'past', 'next'] as const)
    expect(saidIn(whenValue({ key, days: 3 }))).toEqual({ key, days: 3 })
  expect(saidIn('today+7')).toEqual({ key: 'ahead', days: 7 })
  expect(saidIn('2026-01-31').key).toBe('date')
  expect(saidIn('2026-01-31T09:30').key).toBe('time')
  expect(saidIn(undefined).key).toBe('date')
  expect(whenValue({ key: 'time', days: 7 }, '2026-01-31')).toBe('2026-01-31T00:00')
  expect(whenValue({ key: 'date', days: 7 }, '2026-01-31T09:30')).toBe('2026-01-31')
  expect(whenValue({ key: 'date', days: 7 }, 'today')).toMatch(/^\d{4}-\d\d-\d\d$/)
  expect(whenValue({ key: 'past', days: Number.NaN })).toBe('past 0 days')
})

test('matches follow each other the way the grid shows them, and start again at the end', () => {
  const host = tasks(null)
  host.edit([
    {
      edit: 'addRecords',
      table: 'Tasks',
      records: [
        { id: 'r_a', values: { Name: 'Red door', State: 'Done', Tags: ['Red'] } },
        { id: 'r_b', values: { Name: 'Bin', State: 'Open' } },
        { id: 'r_c', values: { Name: 'Sacred text', State: 'Open' } },
      ],
    },
  ])
  const { base } = host.view(),
    { table } = parts(base)
  const fields = fieldsOf(table),
    rows = query(base, table, {})
  const found = foundIn(base, table, rows, fields, 'red')
  expect([...found.keys()]).toEqual(['r_a', 'r_c'])
  const spots = (...by: readonly number[]) => {
    const sorts = by.map((at) => ({ field: fields[at]?.id ?? '', down: false }))
    const groups = sorts.length === 0 ? undefined : branches(base, table, rows, sorts, true)
    return spotsOf(linesOf(rows, groups, new Set(), true), fields, found)
  }
  expect(spots()).toEqual([
    { line: 0, column: 0 },
    { line: 0, column: 2 },
    { line: 2, column: 0 },
  ])
  // Open comes first: a heading, two records and a line to add one, then the heading of Done.
  expect(spots(1).map(({ line }) => line)).toEqual([2, 5, 5])
  // A heading inside that one moves everything down by one more.
  expect(spots(1, 0)[0]?.line).toBeGreaterThan(spots(1)[0]?.line ?? 0)
  const [first, second, third] = spots()
  expect(nextSpot(spots(), undefined, 1)).toEqual(first)
  expect(nextSpot(spots(), undefined, -1)).toEqual(third)
  expect(nextSpot(spots(), first, 1)).toEqual(second)
  expect(nextSpot(spots(), { line: 1, column: 3 }, 1)).toEqual(third)
  expect(nextSpot(spots(), { line: 1, column: 3 }, -1)).toEqual(second)
  expect(nextSpot(spots(), third, 1)).toEqual(first)
  expect(nextSpot(spots(), first, -1)).toEqual(third)
  expect(nextSpot([], first, 1)).toBeUndefined()
  expect(foundIn(base, table, rows, fields, '').size).toBe(0)
})
