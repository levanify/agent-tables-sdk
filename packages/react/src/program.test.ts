import { Effect } from 'effect'
import * as AtomRegistry from 'effect/reactivity/AtomRegistry'
import { expect, test, vi } from 'vitest'
import { program, type Update } from './program.ts'

type Message = { readonly is: 'ask'; readonly what: string } | { readonly is: 'told'; readonly answer: string }
type Command = { readonly do: 'look'; readonly what: string }
const update: Update<readonly string[], Message, Command> = (model, message) =>
  message.is === 'ask' ? [model, [{ do: 'look', what: message.what }]] : [[...model, message.answer], []]

test('messages change the part, and what commands find comes back as messages', async () => {
  const page = AtomRegistry.make(),
    part = program<readonly string[], Message, Command>([], update, ({ what }, tell) =>
      Effect.sync(() => tell({ is: 'told', answer: `${what}!` })).pipe(Effect.delay(5)),
    )
  const seen: (readonly string[])[] = []
  page.subscribe(part, (model) => seen.push(model))
  page.set(part, { is: 'ask', what: 'a' })
  page.set(part, { is: 'ask', what: 'b' })
  await vi.waitFor(() => expect(page.get(part)).toEqual(['a!', 'b!']))
  expect(seen).toEqual([['a!'], ['a!', 'b!']])
})
test('what runs beside a part ends when nobody shows it any more', async () => {
  const page = AtomRegistry.make(),
    ended = vi.fn(),
    part = program<readonly string[], Message, Command>([], update, () =>
      Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(ended))),
    )
  const leave = page.subscribe(part, () => undefined)
  page.set(part, { is: 'ask', what: 'a' })
  await new Promise((done) => setTimeout(done, 20))
  expect(ended).not.toHaveBeenCalled()
  leave()
  await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce())
})
test('a command that is alone ends the one before it', async () => {
  type Look = { readonly do: 'look'; readonly what: string; readonly alone: true }
  const page = AtomRegistry.make(),
    look: Update<readonly string[], Message, Look> = (model, message) =>
      message.is === 'ask'
        ? [model, [{ do: 'look', what: message.what, alone: true }]]
        : [[...model, message.answer], []],
    part = program<readonly string[], Message, Look>([], look, ({ what }, tell) =>
      Effect.sync(() => tell({ is: 'told', answer: what })).pipe(Effect.delay(20)),
    )
  page.subscribe(part, () => undefined)
  for (const what of ['a', 'ab', 'abc']) page.set(part, { is: 'ask', what })
  await vi.waitFor(() => expect(page.get(part)).toEqual(['abc']))
  await new Promise((done) => setTimeout(done, 40))
  expect(page.get(part)).toEqual(['abc'])
})
