import { describe, expect, test } from 'vitest'
import { made, tableNamed } from './base.testing.ts'
import { chartOf, figureOf } from './charts.ts'
import { describeRecords, summary } from './describe.ts'
import { emptyBase, recordsOf, type Widget } from './model.ts'
import { isRefusal } from './refusal.ts'

const orders = made(
  emptyBase,
  { edit: 'addTable', id: 't_shops', name: 'Shops', fields: [{ id: 'f_shop', name: 'Name', kind: 'text' }] },
  {
    edit: 'addTable',
    id: 't_orders',
    name: 'Orders',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_amount', name: 'Amount', kind: 'number', decimals: 2 },
      { id: 'f_took', name: 'Took', kind: 'duration' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Won', 'Lost'] },
      { id: 'f_double', name: 'Double', kind: 'formula', formula: '{Amount} * 2' },
      { id: 'f_no', name: 'No', kind: 'counter', prefix: 'INV-', digits: 4 },
      { id: 'f_in', name: 'Shop', kind: 'link', table: 'Shops' },
    ],
  },
  { edit: 'addRecords', table: 'Shops', records: [{ id: 'r_shop', values: { Name: 'Mine' } }] },
  {
    edit: 'addRecords',
    table: 'Orders',
    records: [
      { values: { Name: 'A', Amount: -5, Stage: 'Won', Took: '0:30' } },
      { values: { Name: 'B', Amount: 700, Stage: 'Won', Took: '1:30', Shop: ['Mine'] } },
      { values: { Name: 'C', Stage: 'Lost' } },
    ],
  },
)
const found = (table: string, field: string, test: string, value: unknown, to?: unknown): unknown => {
  const rule = { field, test, value, ...(to === undefined ? {} : { to }) } as never,
    read = describeRecords(orders, { table, filter: { rules: [rule] } } as never, 0, 10)
  return isRefusal(read) ? read.message : read.records.map(({ values }) => values.Name)
}
describe('a filter on a number that is worked out', () => {
  test.each([
    ['Double', 'is', 1400, ['B']],
    ['Double', 'is', '1400', ['B']],
    ['Double', 'is', '1,400.00', ['B']],
    ['Double', 'isNot', '1400', ['A', 'C']],
    ['Double', 'more', '-20', ['A', 'B']],
    ['Double', 'atMost', '-10', ['A']],
    ['Double', 'is', 'fourteen', []],
    ['No', 'is', 2, ['B']],
    ['No', 'is', '2', ['B']],
    ['No', 'is', 'INV-0002', ['B']],
    ['No', 'is', 'inv-0002', ['B']],
    ['No', 'more', 'INV-0001', ['B', 'C']],
  ])('%s %s %j', (field, how, value, names) => {
    expect(found('Orders', field, how, value)).toEqual(names)
  })
  test('between two numbers written as text', () => {
    expect(found('Orders', 'Double', 'between', '-10', '1400')).toEqual(['A', 'B'])
    expect(found('Orders', 'No', 'between', 'INV-0002', 'INV-0003')).toEqual(['B', 'C'])
  })
})

describe('the average, the least and the most of no numbers', () => {
  test.each(['average', 'min', 'max'] as const)('%s is nothing, and not 0', (how) => {
    const by = summary(orders, { table: 'Orders', by: 'Stage', measure: { how, field: 'Amount' } } as never)
    expect(by).toMatchObject({ groups: [{ Stage: 'Won' }, { Stage: 'Lost', records: 1, value: null }] })
    const none = { table: 'Orders', search: 'nobody', measure: { how, field: 'Amount' } }
    expect(summary(orders, none as never)).toEqual({ records: 0, value: null })
  })
  test('a sum of no numbers is 0', () => {
    const measure = { how: 'sum', field: 'Amount' }
    expect(summary(orders, { table: 'Orders', search: 'nobody', measure } as never)).toEqual({ records: 0, value: 0 })
  })
  test('a dashboard shows no 0 for it either', () => {
    const table = tableNamed(orders, 'Orders'),
      rows = recordsOf(table),
      drawn = { id: 'w_1', title: '', table: table.id, by: 'f_stage', measure: { how: 'average', field: 'f_amount' } }
    const figure = { ...drawn, kind: 'number' } as unknown as Widget,
      bars = { ...drawn, kind: 'bar' } as unknown as Widget
    expect(figureOf(orders, table, figure as never, rows.slice(2), '2026-01-05').text).toBe('–')
    expect(chartOf(orders, table, bars as never, rows).points.map(({ text }) => text)).toEqual(['347.50', ''])
    const line = { ...drawn, kind: 'line' } as unknown as Widget
    expect(chartOf(orders, table, line as never, rows).points.map(({ name }) => name)).toEqual(['Won'])
  })
})
