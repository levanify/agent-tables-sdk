import { refuse } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { type Command, type Message, type Model, start, update } from './find-records.ts'

function after(model: Model, ...messages: readonly Message[]) {
  const did: Command[] = []
  let now = model
  for (const message of messages) {
    const [next, commands] = update(now, message)
    now = next
    did.push(...commands)
  }
  return { now, did }
}
const found = (turn: number, ...names: readonly string[]): Message => ({
  ...{ is: 'found', turn },
  what: { records: names.map((name) => ({ id: `r_${name}`, name })), more: false },
})

test('it looks after a pause in the typing, and at once for somebody who comes to the box', () => {
  expect(after(start, { is: 'typed', words: 'a' }, { is: 'look' }).did).toEqual([
    { do: 'look', alone: true, turn: 1, words: 'a', wait: 250 },
    { do: 'look', alone: true, turn: 2, words: 'a', wait: 0 },
  ])
})
test('only the last one asked for counts, in whatever order the answers come', () => {
  const typed = after(start, { is: 'typed', words: 'a' }, { is: 'typed', words: 'ab' }).now
  expect(after(typed, found(1, 'Ann')).now.found).toBeUndefined()
  expect(after(typed, found(2, 'Abe'), found(1, 'Ann')).now.found?.records).toEqual([{ id: 'r_Abe', name: 'Abe' }])
})
test('the arrow keys stay in the list, and a new list starts at its top', () => {
  const list = after(start, { is: 'look' }, found(1, 'Ann', 'Ben')).now,
    down = { is: 'move', way: 1 } as const,
    up = { is: 'move', way: -1 } as const
  expect(after(list, down, down).now.at).toBe(1)
  expect(after(list, down, up, up).now.at).toBe(0)
  expect(after(list, down, { is: 'look' }, found(2, 'Cy')).now.at).toBe(0)
})
test('a refusal shows its reason and no list', () => {
  const no = after(start, { is: 'look' }, { is: 'found', turn: 1, what: refuse('invalid', 'Not here') })
  expect(no.now).toMatchObject({ found: undefined, problem: 'Not here' })
})
test('closing stops the search, and choosing the only one clears the box', () => {
  const list = after(start, { is: 'typed', words: 'a' }, found(1, 'Ann')).now,
    closed = after(list, { is: 'close' })
  expect(closed).toMatchObject({ now: { found: undefined, words: 'a' }, did: [{ words: undefined }] })
  expect(after(closed.now, found(1, 'Ann')).now.found).toBeUndefined()
  expect(after(list, { is: 'chosen' }).now).toMatchObject({ found: undefined, words: '' })
})
