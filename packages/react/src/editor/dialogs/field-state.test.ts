import {
  colors,
  emptyBase,
  type Field,
  idsFrom,
  isRefusal,
  type RawEdit,
  request,
  type Table,
} from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { type Around, editOf, type Message, type Model, startWith, update } from './field-state.ts'

const context = { id: idsFrom('field'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
const edits: readonly RawEdit[] = [
  { edit: 'addTable', id: 't_people', name: 'People', fields: [{ id: 'f_who', name: 'Who', kind: 'text' }] },
  {
    ...{ edit: 'addTable', id: 't_teas', name: 'Teas' },
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_price', name: 'Price', kind: 'number', format: 'plain', decimals: 0 },
      { id: 'f_sort', name: 'Sort', kind: 'choice', options: [{ name: 'Green' }, { name: 'Black' }] },
      { id: 'f_buyer', name: 'Buyer', kind: 'link', table: 'People' },
    ],
  },
]
const done = request(emptyBase, edits, context, 'owner')
if (isRefusal(done)) throw new Error(done.message)
const { base } = done
const tableOf = (id: string): Table => {
  const table = base.tables[id]
  if (table === undefined) throw new Error(`No table ${id}`)
  return table
}
const inTeas = (id?: string): Around => {
  const table = tableOf('t_teas'),
    field: Field | undefined = id === undefined ? undefined : table.fields[id]
  return { base, table, field }
}
const after = (around: Around, ...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], startWith(around))
/** The edit is one that the engine takes. */
function made(around: Around, ...messages: readonly Message[]): RawEdit {
  const gave = editOf(after(around, ...messages), around)
  if ('problem' in gave) throw new Error(gave.problem)
  const taken = request(base, [gave.edit], context, 'owner')
  if (isRefusal(taken)) throw new Error(taken.message)
  return gave.edit
}
const rules: Model['draft']['filter'] = { match: 'all', rules: [] }

test('a new field starts as text and needs a name', () => {
  expect(editOf(after(inTeas()), inTeas())).toEqual({ problem: 'Give the field a name' })
  expect(made(inTeas(), { is: 'fill in', name: ' Origin ' })).toMatchObject({
    edit: 'addField',
    table: 't_teas',
    field: { name: 'Origin', kind: 'text' },
  })
})
test('trying another kind loses nothing', () => {
  const model = after(
    inTeas(),
    { is: 'fill in', kind: 'date', time: true },
    { is: 'fill in', kind: 'text' },
    { is: 'fill in', kind: 'date' },
  )
  expect(model).toMatchObject({ kind: 'date', time: true })
})
test('money starts with two decimals, but keeps those that were chosen', () => {
  expect(after(inTeas('f_price'), { is: 'show as', format: 'money' }).decimals).toBe(2)
  expect(after(inTeas('f_price'), { is: 'decimals', count: 3 }, { is: 'show as', format: 'money' }).decimals).toBe(3)
  expect(after(inTeas('f_price'), { is: 'show as', format: 'percent' }).decimals).toBe(0)
})
test('decimals are whole and between 0 and 8, and nothing is 0', () => {
  const count = (given: number) => after(inTeas(), { is: 'decimals', count: given }).decimals
  expect([12, -1, 2.6, Number.NaN].map(count)).toEqual([8, 0, 3, 0])
})
test('a currency is only sent with money', () => {
  const kind: Message = { is: 'fill in', name: 'Cost', kind: 'number', symbol: '€' }
  expect(made(inTeas(), kind)).toMatchObject({ field: { format: 'plain', symbol: '' } })
  expect(made(inTeas(), kind, { is: 'show as', format: 'money' })).toMatchObject({
    field: { format: 'money', symbol: '€', decimals: 2 },
  })
})
test('options are added, named, moved up and removed, and blank ones are left out', () => {
  const green = after(inTeas('f_sort')).options[0]?.key ?? '',
    around = inTeas('f_sort')
  const steps: readonly Message[] = [
    { is: 'add option', key: 'new' },
    { is: 'change option', key: 'new', parts: { name: 'White' } },
    { is: 'add option', key: 'blank' },
    { is: 'move option up', key: 'new' },
    { is: 'remove option', key: green },
  ]
  expect(after(around, ...steps).options.map(({ name }) => name)).toEqual(['White', 'Black', ''])
  expect(made(around, ...steps)).toMatchObject({
    edit: 'changeField',
    options: [{ name: 'White', color: colors[3] }, { name: 'Black' }],
  })
  expect(JSON.stringify(made(around, ...steps))).not.toContain('"key"')
})
test('the first option cannot move further up, and one that is gone changes nothing', () => {
  const model = after(inTeas('f_sort')),
    [first] = model.options
  expect(update(model, { is: 'move option up', key: first?.key ?? '' })[0]).toBe(model)
  expect(update(model, { is: 'move option up', key: 'gone' })[0]).toBe(model)
})
test('rules about one table do not stay for another', () => {
  const ruled: Message = { is: 'draft', parts: { filter: rules } },
    { match } = after(inTeas())
  expect(after(inTeas(), ruled, { is: 'fill in', name: 'A' }).draft.filter).toBe(rules)
  expect(after(inTeas(), ruled, { is: 'link to', table: 't_teas' })).toMatchObject({
    target: 't_teas',
    draft: { filter: undefined },
  })
  expect(after(inTeas(), ruled, { is: 'follow', link: 'f_buyer' }).draft.filter).toBeUndefined()
  expect(after(inTeas(), ruled, { is: 'match', match: { ...match, how: 'count' } }).draft.filter).toBe(rules)
  expect(after(inTeas(), ruled, { is: 'match', match: { ...match, table: 't_teas' } }).draft.filter).toBeUndefined()
})
test('a rollup follows the first link, and takes a field that is at its other end', () => {
  const rollup: Message = { is: 'fill in', name: 'Buyers', kind: 'rollup' }
  expect(made(inTeas(), rollup)).toMatchObject({ field: { kind: 'rollup', link: 'f_buyer', how: 'count' } })
  expect(made(inTeas(), rollup, { is: 'fill in', kind: 'lookup', from: 'f_who' })).toMatchObject({
    field: { kind: 'lookup', link: 'f_buyer', field: 'f_who' },
  })
  // A field of another table is left out.
  const wrong = editOf(after(inTeas(), rollup, { is: 'fill in', from: 'f_price' }), inTeas())
  expect('edit' in wrong && wrong.edit).not.toHaveProperty('field.field')
})
test('a rollup needs a link, and a match needs fields to compare', () => {
  // The link in the other table leaves a field here as well, so this one has neither.
  const table = { ...tableOf('t_people'), fields: {} },
    alone: Around = { base, table, field: undefined }
  expect(editOf(after(alone, { is: 'fill in', name: 'All', kind: 'rollup' }), alone)).toEqual({
    problem: 'Add a link to another table first',
  })
  const matching: Message = { is: 'fill in', name: 'Same', kind: 'match' }
  expect(editOf(after(inTeas(), matching), inTeas())).toEqual({
    problem: 'Choose the fields that have to be the same',
  })
  expect(
    made(inTeas(), matching, {
      is: 'match',
      match: { table: 't_people', pairs: [{ here: 'f_name', there: 'f_who' }], how: 'count' },
    }),
  ).toMatchObject({ field: { kind: 'match', table: 't_people', pairs: [{ here: 'f_name', there: 'f_who' }] } })
})
test('what is missing is kept until the next try', () => {
  expect(after(inTeas(), { is: 'refused', problem: 'Give the field a name' }).problem).toBe('Give the field a name')
})
