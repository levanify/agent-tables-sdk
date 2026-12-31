import { expect, test } from 'vitest'
import { type Message, type Model, start, update } from './table-state.ts'

const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)

test('each view keeps its own look', () => {
  const wide = { day: 20_000 },
    model = after({ is: 'look', view: 'a', look: wide }, { is: 'look', view: 'b', look: {} })
  expect(model.looks).toEqual({ a: wide, b: {} })
})
test('searching, a dialog and an extension do not touch each other', () => {
  const model = after(
    { is: 'search', words: 'tea' },
    { is: 'hide others', on: false },
    { is: 'ask', dialog: 'rename' },
    { is: 'show in', extension: 'example' },
  )
  expect(model).toEqual({ ...start, search: 'tea', hides: false, dialog: 'rename', extension: 'example' })
  expect(update(model, { is: 'answered' })[0]).toEqual({ ...model, dialog: undefined })
  expect(update(model, { is: 'show in', extension: undefined })[0]).toEqual({ ...model, extension: undefined })
})
