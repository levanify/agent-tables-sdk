import { expect, test } from 'vitest'
import { type Message, type Model, start, update } from './find-state.ts'

const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)

test('what is filled in leaves the rest as it is', () => {
  expect(after({ is: 'fill in', find: 'tea' }, { is: 'fill in', whole: true })).toEqual({
    ...start,
    find: 'tea',
    whole: true,
  })
})
test('a find without its tick is left out, until it is ticked again', () => {
  const both = after({ is: 'tick', key: 'a', on: false }, { is: 'tick', key: 'b', on: false })
  expect([...both.left]).toEqual(['a', 'b'])
  expect([...update(both, { is: 'tick', key: 'a', on: true })[0].left]).toEqual(['b'])
})
test('ticks stay when something else is looked for', () => {
  expect(after({ is: 'tick', key: 'a', on: false }, { is: 'fill in', find: 'x' }).left.has('a')).toBe(true)
})
test('shows a hundred more at a time', () => {
  expect(after({ is: 'show more' }, { is: 'show more' }).count).toBe(300)
})
