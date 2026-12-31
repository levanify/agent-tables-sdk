import { expect, test } from 'vitest'
import { type Message, type Model, startWith, update } from './state.ts'

const after = (model: Model, ...messages: readonly Message[]) =>
  messages.reduce((now, one) => update(now, one)[0], model)
const orders = { kind: 'table', id: 't_1' } as const,
  record = { table: 't_1', record: 'r_1' }

test('an editor starts with nothing chosen, or with the record it is given', () => {
  expect(startWith(undefined)).toMatchObject({ chosen: undefined, opened: undefined, asking: undefined })
  expect(startWith(record)).toMatchObject({ chosen: orders, opened: record })
})
test('going elsewhere closes the record, unless it is of the table that shows', () => {
  const open = after(startWith(record), { is: 'pick records', view: 'v_1', records: ['r_1'] })
  expect(after(open, { is: 'go', to: orders })).toMatchObject({ opened: record, picked: { view: '', records: [] } })
  expect(after(open, { is: 'go', to: { kind: 'table', id: 't_2' } }).opened).toBeUndefined()
  expect(after(open, { is: 'go', to: { kind: 'form', id: 't_1' } }).opened).toBeUndefined()
})
test('something that was made shows at once, and the open record stays', () => {
  const place = { kind: 'form', id: 'm_1' } as const
  expect(after(startWith(record), { is: 'made', place })).toMatchObject({ chosen: place, opened: record })
})
test('each table keeps its view, and another view starts with no records chosen', () => {
  const model = after(
    startWith(undefined),
    { is: 'pick records', view: 'v_1', records: ['r_1'] },
    { is: 'pick view', table: 't_1', view: 'v_2' },
    { is: 'pick view', table: 't_2', view: 'v_3' },
  )
  expect(model).toMatchObject({ views: { t_1: 'v_2', t_2: 'v_3' }, picked: { records: [] } })
})
test('records open and close', () => {
  const open = after(startWith(undefined), { is: 'open', record: { ...record, among: ['r_1', 'r_2'] } })
  expect(open).toMatchObject({ opened: { among: ['r_1', 'r_2'] }, chosen: undefined })
  expect(after(open, { is: 'close record' }).opened).toBeUndefined()
})
test('one box at a time is open over the page', () => {
  const asked = after(
    startWith(undefined),
    { is: 'ask', what: { does: 'trash' } },
    { is: 'ask', what: { ...orders, does: 'rename' } },
  )
  expect(asked.asking).toEqual({ ...orders, does: 'rename' })
  expect(after(asked, { is: 'answered' }).asking).toBeUndefined()
})
test('the list of extensions opens and closes', () => {
  const open = after(startWith(undefined), { is: 'show extensions', on: true })
  expect([open.isListOpen, after(open, { is: 'show extensions', on: false }).isListOpen]).toEqual([true, false])
})
