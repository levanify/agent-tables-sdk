import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { messageOf, paged, polled, Resource } from './resource.ts'
import { speak } from './words/say.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  speak('en-US')
})
const soon = () => vi.advanceTimersByTimeAsync(0)

test('what is read from the server comes to everybody who shows it, once', async () => {
  const load = vi.fn(() => Promise.resolve('tea')),
    one = vi.fn(),
    two = vi.fn()
  const resource = new Resource(load)
  expect(resource.read()).toEqual({})
  const stop = resource.subscribe(one)
  resource.subscribe(two)
  await soon()
  expect(resource.read()).toEqual({ value: 'tea' })
  expect([load, one, two].map((each) => each.mock.calls.length)).toEqual([1, 1, 1])
  stop()
  await resource.refresh()
  expect([load, one, two].map((each) => each.mock.calls.length)).toEqual([2, 1, 2])
})
test('an answer that comes late does not take the place of a newer one', async () => {
  const answers: ((value: string) => void)[] = [],
    resource = new Resource(() => new Promise<string>((resolve) => answers.push(resolve)))
  const reads = [resource.refresh(), resource.refresh()]
  answers[1]?.('new')
  answers[0]?.('old')
  await Promise.all(reads)
  expect(resource.read()).toEqual({ value: 'new' })
})
test('when a read fails, the last answer stays, with what went wrong', async () => {
  const load = vi.fn(() => Promise.resolve('tea')),
    resource = new Resource(load)
  await resource.refresh()
  load.mockRejectedValueOnce(new Error('The server is away'))
  await resource.refresh()
  expect(resource.read()).toEqual({ value: 'tea', error: 'The server is away' })
  await resource.refresh()
  expect(resource.read()).toEqual({ value: 'tea' })
})
test('what went wrong is in the language of the page', () => {
  speak('de', { 'Something went wrong': 'Etwas ist schiefgegangen' })
  expect(messageOf('no error at all')).toBe('Etwas ist schiefgegangen')
  expect(messageOf(new Error('Something went wrong'))).toBe('Etwas ist schiefgegangen')
})
test.each([
  ['a resource with a time', (load: () => Promise<number>) => new Resource(load, 5_000)],
  ['polled', (load: () => Promise<number>) => polled(load, 5_000)],
])('%s reads again and again, for as long as somebody shows it', async (_, make) => {
  let count = 0
  const resource = make(() => Promise.resolve(++count))
  const stops = [resource.subscribe(vi.fn()), resource.subscribe(vi.fn())]
  await vi.advanceTimersByTimeAsync(10_000)
  expect(resource.read()).toEqual({ value: 3 })
  stops[0]?.()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(resource.read()).toEqual({ value: 4 })
  stops[1]?.()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(count).toBe(4)
})
test('a long list is read a part at a time, and again as far as it is shown', async () => {
  const load = vi.fn((after = 0) =>
    Promise.resolve({ items: [after + 1, after + 2], next: after < 4 ? after + 2 : undefined }),
  )
  const { all, more } = paged(load)
  await all.refresh()
  expect(all.read()).toEqual({ value: { items: [1, 2], hasMore: true } })
  await more()
  expect(all.read()).toEqual({ value: { items: [1, 2, 3, 4], hasMore: true } })
  await all.refresh()
  expect(load.mock.calls.map(([after]) => after)).toEqual([undefined, undefined, 2, undefined, 2])
  await more()
  await more()
  expect(all.read()).toEqual({ value: { items: [1, 2, 3, 4, 5, 6], hasMore: false } })
})
