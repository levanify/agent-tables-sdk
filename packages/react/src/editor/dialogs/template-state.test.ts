import { expect, test } from 'vitest'
import { type Message, type Model, update } from './template-state.ts'

const start: Model = { name: '', values: {}, linked: [], problem: undefined }
const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)

test('two records along the same link are told apart', () => {
  const both = after(
    { is: 'add linked', key: 'a', field: 'f_1' },
    { is: 'add linked', key: 'b', field: 'f_1' },
    { is: 'linked values', key: 'b', values: { f_9: 'Uji' } },
  )
  expect(both.linked).toEqual([
    { key: 'a', field: 'f_1', values: {} },
    { key: 'b', field: 'f_1', values: { f_9: 'Uji' } },
  ])
  expect(update(both, { is: 'leave out', key: 'a' })[0].linked).toEqual([both.linked[1]])
})
test('name, values and what is wrong do not touch each other', () => {
  expect(
    after({ is: 'name', name: 'Order' }, { is: 'values', values: { f_1: 'Tea' } }, { is: 'refused', problem: 'No' }),
  ).toEqual({ name: 'Order', values: { f_1: 'Tea' }, linked: [], problem: 'No' })
})
