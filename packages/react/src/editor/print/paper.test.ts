import { emptyBase, idsFrom, inOrder, isRefusal, type RawEdit, recordsOf, request } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { countText, fieldsShown, hoursSeen, inPages, paperLines, withOnly } from './paper.ts'

const edits: readonly RawEdit[] = [
  {
    edit: 'addTable',
    id: 't_1',
    name: 'People',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Won'] },
      { id: 'f_note', name: 'Note', kind: 'text' },
    ],
  },
  { edit: 'addView', id: 'v_1', table: 't_1', name: 'By stage', kind: 'grid', group: 'Stage', hidden: ['Note'] },
  {
    edit: 'addRecords',
    table: 't_1',
    records: [
      { id: 'r_a', values: { Name: 'Ada', Stage: 'Won' } },
      { id: 'r_b', values: { Name: 'Bob', Stage: 'Lead' } },
      { id: 'r_c', values: { Name: 'Cy', Stage: 'Won' } },
    ],
  },
]
const context = { id: idsFrom('paper'), by: 'u_1', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
const people = () => {
  const done = request(emptyBase, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  const table = done.base.tables['t_1'],
    view = table?.views['v_1']
  if (table === undefined || view === undefined) throw new Error('No table')
  return { base: done.base, table, view }
}

test('every record prints under the heading of its group', () => {
  const { base, table, view } = people(),
    lines = paperLines(base, table, view, recordsOf(table))
  expect(
    lines.map((line) =>
      line.kind === 'group' ? `${line.group.name} (${line.group.rows.length})` : line.kind === 'row' ? line.row.id : '',
    ),
  ).toEqual(['Lead (1)', 'r_b', 'Won (2)', 'r_a', 'r_c'])
})
test('the fields to print can be others than the view shows, and the name always prints', () => {
  const { table, view } = people(),
    names = (of: typeof view) => fieldsShown(table, of).map(({ name }) => name)
  expect(names(view)).toEqual(['Name', 'Stage'])
  expect(names(withOnly(table, view, new Set(['f_note'])))).toEqual(['Name', 'Note'])
  expect(names(withOnly(table, view, new Set()))).toEqual(['Name'])
  expect(inOrder(table.views)).toContain(view)
})
test('what comes one below the other is parted so that nothing is cut by the end of a page', () => {
  expect(inPages([4, 4, 4, 4, 4], (high) => high, 10)).toEqual([[4, 4], [4, 4], [4]])
  // One that is higher than a page stands alone.
  expect(inPages([3, 20, 3, 3], (high) => high, 10)).toEqual([[3], [20], [3, 3]])
  expect(inPages([], () => 1, 10)).toEqual([])
})
test('a day prints the hours of work, and earlier or later ones only with a record in them', () => {
  expect(hoursSeen([])).toEqual({ from: 8, to: 18 })
  expect(
    hoursSeen([
      { from: 390, to: 420 },
      { from: undefined, to: 0 },
      { from: 1_200, to: 1_290 },
    ]),
  ).toEqual({
    from: 6,
    to: 22,
  })
  expect(hoursSeen([{ from: 1_380, to: 1_500 }]).to).toBe(24)
})
test('records are counted in words', () => {
  expect([1, 2, 2_500].map(countText)).toEqual(['1 record', '2 records', '2,500 records'])
})
