import { type HeldFile, mostAsked, packFile } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { type Message, type Model, start, update } from './page-form-state.ts'

const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)
const held = (id: string): HeldFile => ({ id, name: `${id}.png`, type: 'image/png', size: 1 })
const chosen = (count: number) => Array.from({ length: count }, (_, at) => new File(['a'], `${at}.txt`))

test('files join the answer, and other answers given meanwhile stay', () => {
  const model = after(
    { is: 'answer', field: 'photo', value: [packFile(held('a'))] },
    { is: 'add files', field: 'photo', files: chosen(1), has: 1 },
    { is: 'answer', field: 'name', value: 'Ann' },
  )
  expect(model.adding).toBe('photo')
  const added = update(model, { is: 'files added', field: 'photo', files: [held('b')] })[0]
  expect(added).toMatchObject({ adding: undefined, answers: { name: 'Ann' } })
  expect(added.answers.photo).toEqual([packFile(held('a')), packFile(held('b'))])
})
test('takes no more files than fit, and says so', () => {
  const files = chosen(mostAsked)
  expect(update(start, { is: 'add files', field: 'photo', files, has: 1 })[1]).toEqual([
    { do: 'say', text: `At most ${mostAsked} files can be added here` },
    { do: 'add files', field: 'photo', files: files.slice(0, -1) },
  ])
  expect(update(start, { is: 'add files', field: 'photo', files, has: 0 })[1]).toEqual([
    { do: 'add files', field: 'photo', files },
  ])
})
test('a missing answer is shown, and sending starts a blank form', () => {
  const [model, commands] = update(after({ is: 'answer', field: 'name', value: 'Ann' }), { is: 'not whole' })
  expect(model).toMatchObject({ isChecked: true, answers: { name: 'Ann' } })
  expect(commands).toEqual([{ do: 'show wrong' }])
  expect(update(model, { is: 'sent' })[0]).toEqual({ ...start, added: 1 })
})
