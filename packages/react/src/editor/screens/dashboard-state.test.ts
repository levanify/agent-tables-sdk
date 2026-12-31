import { expect, test } from 'vitest'
import { type Message, type Model, start, update, type Way } from './dashboard-state.ts'

const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)
const at = { x: 6, y: 2, w: 4, h: 3 }
const grab = (way: Way): Message => ({
  ...{ is: 'grab', id: 'w_1', way, start: at },
  from: { x: 100, y: 100 },
  unit: { x: 50, y: 20 },
})
const pull = (x: number, y: number): Message => ({ is: 'pull', to: { x, y } })

test('a widget follows the pointer by whole columns and rows, and stays on the page', () => {
  expect(after(grab('move'), pull(180, 131)).drag?.place).toEqual({ ...at, x: 8, y: 4 })
  expect(after(grab('move'), pull(-900, -900)).drag?.place).toEqual({ ...at, x: 0, y: 0 })
})
test('a widget is at least two columns and rows, and at most as wide as the page', () => {
  expect(after(grab('size'), pull(200, 140)).drag?.place).toEqual({ ...at, w: 6, h: 5 })
  expect(after(grab('size'), pull(900, 100)).drag?.place).toEqual({ ...at, w: 6 })
  expect(after(grab('size'), pull(-900, -900)).drag?.place).toEqual({ ...at, w: 2, h: 2 })
})
test('a step within the same place changes nothing, so nothing is drawn', () => {
  const model = after(grab('move'), pull(150, 100))
  expect(update(model, pull(155, 104))[0]).toBe(model)
  expect(update(start, pull(155, 104))[0]).toBe(start)
})
test('where it was grabbed is remembered until it is let go', () => {
  const model = after(grab('move'))
  expect(model.drag?.place).toBe(model.drag?.start)
  expect(update(model, { is: 'let go' })[0].drag).toBeUndefined()
})
test('a chart shows as numbers and back, each on its own', () => {
  const both = after({ is: 'numbers or chart', widget: 'a' }, { is: 'numbers or chart', widget: 'b' })
  expect(both.asNumbers).toEqual(['a', 'b'])
  expect(update(both, { is: 'numbers or chart', widget: 'a' })[0].asNumbers).toEqual(['b'])
})
test('each review keeps its own choice', () => {
  const choice = { record: 'r_1', at: 0 },
    model = after({ is: 'choose', widget: 'a', choice }, { is: 'choose', widget: 'b', choice: { ...choice, at: 1 } })
  expect(model.choices).toEqual({ a: choice, b: { ...choice, at: 1 } })
})
test('dialogs, own filters and what is told do not touch each other', () => {
  const rows = { title: 'Green', table: 't_1', rows: [] },
    model = after(
      { is: 'edit', widget: { title: '', kind: 'text', measure: { how: 'count' } } },
      { is: 'show rows', rows },
      { is: 'filter for me', filters: [] },
      { is: 'tell', text: 'Column 2' },
      { is: 'print', on: true },
    )
  expect(model).toMatchObject({ editing: { kind: 'text' }, shown: rows, own: [], told: 'Column 2', isPrinting: true })
  expect(update(model, { is: 'edit', widget: undefined })[0]).toEqual({ ...model, editing: undefined })
  expect(update(model, { is: 'show rows', rows: undefined })[0]).toEqual({ ...model, shown: undefined })
  expect(update(model, { is: 'print', on: false })[0]).toEqual({ ...model, isPrinting: false })
})
