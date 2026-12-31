import { expect, test } from 'vitest'
import { type Message, type Model, start, update } from './grid-state.ts'

const a = { row: 'r_1', field: 'f_1', group: undefined },
  b = { ...a, row: 'r_3' }
const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)

test('writing in a cell leaves the choice as it is, and starts with the letter that was typed', () => {
  const model = after({ is: 'choose', cells: { at: a, from: b } }, { is: 'write', at: a, start: 'x' })
  expect(model).toEqual({ ...start, chosen: { at: a, from: b }, writing: { at: a, start: 'x' } })
  expect(update(model, { is: 'write', at: b })[0].writing).toEqual({ at: b })
  expect(update(model, { is: 'stop writing' })[0]).toEqual({ ...model, writing: undefined })
})
test('cells are continued step by step until that ends', () => {
  const model = after({ is: 'fill to', spot: { line: 3, column: 1 } }, { is: 'fill to', spot: { line: 4, column: 1 } })
  expect(model.filling).toEqual({ line: 4, column: 1 })
  expect(update(model, { is: 'stop filling' })[0]).toEqual(start)
})
test('a width is dragged until it is let go', () => {
  const model = after({ is: 'size', field: 'f_1', width: 140 }, { is: 'size', field: 'f_1', width: 150 })
  expect(model.sizing).toEqual({ field: 'f_1', width: 150 })
  expect(update(model, { is: 'sized' })[0]).toEqual(start)
})
test('ending what never began changes nothing, so nothing is drawn', () => {
  expect(update(start, { is: 'stop filling' })[0]).toBe(start)
  expect(update(start, { is: 'stop writing' })[0]).toBe(start)
})
test('nothing is chosen after the choice is taken back', () => {
  expect(after({ is: 'choose', cells: { at: a, from: a } }, { is: 'choose', cells: undefined })).toEqual(start)
})
