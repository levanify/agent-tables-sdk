import { type HeldFile, mostInComment } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { isReady, keptText, type Message, type Model, offeredIn, startWith, update } from './writing-state.ts'

const ann = { id: 'u_ann', name: 'Ann' },
  otherAnn = { id: 'u_ann2', name: 'Ann' },
  bob = { id: 'u_bob', name: 'Bob' },
  people = [ann, otherAnn, bob]
const blank = startWith('', [], people)
const after = (start: Model, ...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)
const held = (id: string): HeldFile => ({ id, name: `${id}.png`, type: 'image/png', size: 1 })
const chosen = (count: number) => Array.from({ length: count }, (_, at) => new File(['a'], `${at}.txt`))

test('starts with names for the people who are here, and leaves the mention of somebody who has left', () => {
  const model = startWith('Hi <@u_bob> and <@u_gone>', [held('a')], people)
  expect(model).toMatchObject({ text: 'Hi @Bob and <@u_gone>', picked: [bob] })
  expect(keptText(model, people)).toBe('Hi <@u_bob> and <@u_gone>')
})
test('of two people with one name the picked one is meant', () => {
  const model = after(blank, { is: 'type', text: '@An' }, { is: 'mention', person: otherAnn, text: '@Ann ' })
  expect(keptText(model, people)).toContain('<@u_ann2>')
  expect(model.word).toBeUndefined()
})
test('offers people whose name has the word, and starts at the first for another word', () => {
  const model = after(blank, { is: 'look for', word: 'a' }, { is: 'go to', at: 1 })
  expect(offeredIn(model, people)).toEqual([ann, otherAnn])
  expect(update(model, { is: 'look for', word: 'a' })[0]).toBe(model)
  expect(after(model, { is: 'look for', word: 'b' })).toMatchObject({ word: 'b', at: 0 })
  expect(offeredIn(after(model, { is: 'look for', word: undefined }), people)).toEqual([])
})
test('is ready with a text or a file, but not while files are on their way', () => {
  expect(isReady(after(blank, { is: 'type', text: '  ' }))).toBe(false)
  expect(isReady(after(blank, { is: 'type', text: 'Hi' }))).toBe(true)
  const adding = after(blank, { is: 'type', text: 'Hi' }, { is: 'add files', files: chosen(2) })
  expect(adding.adding).toBe(2)
  expect(isReady(adding)).toBe(false)
  // One of the two was refused.
  const added = after(adding, { is: 'type', text: '' }, { is: 'files added', count: 2, files: [held('a')] })
  expect(added).toMatchObject({ adding: 0, files: [held('a')] })
  expect(isReady(added)).toBe(true)
})
test('takes no more files than a comment holds, counting those on their way', () => {
  const files = chosen(mostInComment + 1),
    [model, commands] = update(blank, { is: 'add files', files })
  expect(model.adding).toBe(mostInComment)
  expect(commands).toEqual([
    { do: 'say', text: `A comment holds at most ${mostInComment} files` },
    { do: 'add files', files: files.slice(0, mostInComment) },
  ])
  expect(update(model, { is: 'add files', files: chosen(1) })).toEqual([
    model,
    [expect.objectContaining({ do: 'say' })],
  ])
})
test('a file can be taken out, and sending clears the box', () => {
  const files = [held('a'), held('b')],
    model = startWith('Hi <@u_bob>', files, people),
    [first] = model.files
  if (first === undefined) throw new Error('No file')
  expect(after(model, { is: 'remove file', file: first }).files).toEqual([held('b')])
  expect(after(model, { is: 'sent' })).toMatchObject({ text: '', files: [], picked: [] })
})
