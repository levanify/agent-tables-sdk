import { expect, test } from 'vitest'
import { type Command, chosenIn, type Message, type Model, start, update } from './sync-state.ts'

const teas = {
  id: 't_1',
  name: 'Teas',
  views: [
    { id: 'v_1', name: 'All' },
    { id: 'v_2', name: 'Green' },
  ],
}
const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)
const does = (model: Model, message: Message): readonly Command[] => update(model, message)[1]
const inTeas: readonly Message[] = [
  { is: 'pick base', base: 'b_1' },
  { is: 'tables came', tables: [teas] },
  { is: 'pick table', table: 't_1' },
]

test('choosing a base reads its tables, and forgets the table of the one before', () => {
  const model = after(...inTeas, { is: 'fill in', view: 'v_2' })
  expect(update(model, { is: 'pick base', base: 'b_2' })).toEqual([
    { ...model, base: 'b_2', tables: undefined, table: '', view: '' },
    [{ do: 'read tables', base: 'b_2', alone: true }],
  ])
})
test('without a base there are no tables', () => {
  expect(after(...inTeas, { is: 'pick base', base: '' })).toMatchObject({ base: '', tables: [], table: '' })
})
test('why the tables did not come is forgotten with the next base', () => {
  const failed = after({ is: 'pick base', base: 'b_1' }, { is: 'no tables came', problem: 'Not there' })
  expect(failed).toMatchObject({ tables: undefined, tablesProblem: 'Not there' })
  expect(update(failed, { is: 'pick base', base: 'b_2' })[0].tablesProblem).toBeUndefined()
})
test('a table is read through its first view until another one is chosen', () => {
  expect(chosenIn(after(...inTeas)).view?.id).toBe('v_1')
  expect(chosenIn(after(...inTeas, { is: 'fill in', view: 'v_2' })).view?.id).toBe('v_2')
  expect(
    chosenIn(after(...inTeas, { is: 'fill in', view: 'v_2' }, { is: 'pick table', table: '' })).view,
  ).toBeUndefined()
})
test('a view needs a base and a table, and the new table gets the name of that one', () => {
  expect(after({ is: 'add' })).toMatchObject({ isAdding: false, problem: 'Choose a base and a table' })
  expect(does(after(...inTeas, { is: 'fill in', keeps: true }), { is: 'add' })).toEqual([
    { do: 'add', name: 'Teas', source: { keeps: true, view: { base: 'b_1', table: 't_1', view: 'v_1' } } },
  ])
  expect(does(after(...inTeas, { is: 'fill in', name: ' Ours ' }), { is: 'add' })).toMatchObject([{ name: 'Ours' }])
})
test('a CSV needs its address', () => {
  const csv: Message = { is: 'fill in', from: 'csv' }
  expect(after(csv, { is: 'fill in', url: ' ' }, { is: 'add' }).problem).toBe('Write the address of the CSV')
  const url = ' https://example.com/stock.csv '
  expect(does(after(csv, { is: 'fill in', url }), { is: 'add' })).toEqual([
    { do: 'add', name: 'New table', source: { keeps: false, csv: { url: url.trim(), minutes: 60 } } },
  ])
  expect(does(after(csv, { is: 'fill in', url, match: ' SKU ', minutes: 15 }), { is: 'add' })).toMatchObject([
    { source: { csv: { match: 'SKU', minutes: 15 } } },
  ])
})
test('a second press does not add it twice, and after a problem it can be tried again', () => {
  const adding = after(...inTeas, { is: 'add' })
  expect(does(adding, { is: 'add' })).toEqual([])
  const failed = update(adding, { is: 'not added', problem: 'Not allowed' })[0]
  expect(failed).toMatchObject({ isAdding: false, problem: 'Not allowed' })
  expect(update(failed, { is: 'add' })).toEqual([
    { ...failed, isAdding: true, problem: undefined },
    [expect.objectContaining({ do: 'add' })],
  ])
})
