import {
  asked,
  emptyBase,
  type HeldFile,
  idsFrom,
  isRefusal,
  type OpenForm,
  openForm,
  packFile,
  type RawEdit,
  request,
} from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { type Command, type Message, type Model, pagesOf, startWith, updateOf } from './form-state.ts'

const context = { id: idsFrom('form'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
/** A form of two pages: a name that is needed, and then a photo and a note. */
function formWith(settings: object = {}): OpenForm {
  const edits: readonly RawEdit[] = [
    {
      ...{ edit: 'addTable', id: 't_1', name: 'Teas' },
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_photo', name: 'Photo', kind: 'files' },
        { id: 'f_note', name: 'Note', kind: 'text' },
      ],
    },
    {
      ...{ edit: 'addForm', id: 'm_1', table: 'Teas', name: 'Ask', open: true },
      questions: [
        { field: 'Name', required: true },
        { heading: 'More', text: '', page: true },
        { field: 'Photo', most: 2 },
        { field: 'Note', required: true },
      ],
      ...settings,
    },
  ]
  const done = request(emptyBase, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  const open = openForm(done.base, 'm_1')
  if (isRefusal(open)) throw new Error(open.message)
  return open
}
const open = formWith(),
  first = startWith({}, undefined)
function after(model: Model, messages: readonly Message[], { form = open, keeps = false, start = {} } = {}) {
  const update = updateOf(form, start, keeps),
    did: Command[] = []
  let now = model
  for (const message of messages) {
    const [next, commands] = update(now, message)
    now = next
    did.push(...commands)
  }
  return { now, did }
}
const says = (field: string, value: string): Message => ({ is: 'answer', field, value }),
  goOn: Message = { is: 'go on' }
const file = (id: string): HeldFile => ({ id, name: `${id}.png`, type: 'image/png', size: 3 })
const photo = (answers: Model['answers']) => {
  const found = asked(open, answers)
    .pages.flat()
    .flatMap(({ questions }) => questions)
    .find(({ field }) => field.id === 'f_photo')
  if (found === undefined) throw new Error('No question for photos')
  return found
}

test('the form has two pages', () => {
  expect(pagesOf(open, first)).toMatchObject({ page: 0, isLast: false })
  expect(pagesOf(open, { ...first, at: 9 })).toMatchObject({ page: 1, isLast: true })
})
test('going on needs right answers, and shows the first wrong one', () => {
  const wrong = after(first, [goOn])
  expect(wrong).toMatchObject({ now: { at: 0, isChecked: true, isMoved: false }, did: [{ do: 'show wrong' }] })
  expect(wrong.now.problem).toBe('Some answers need another look')
  const right = after(wrong.now, [says('f_name', 'Sencha'), goOn])
  expect(right).toMatchObject({ now: { at: 1, isChecked: false, isMoved: true, problem: undefined }, did: [] })
  expect(after(right.now, [{ is: 'back' }]).now.at).toBe(0)
})
test('sending checks all pages, and goes back to the first that needs a look', () => {
  const { now, did } = after({ ...first, at: 1 }, [says('f_note', 'Good'), goOn])
  expect([now.at, now.state, did]).toEqual([0, 'filling', []])
})
test('the form is sent once, however often somebody presses, and thanks after the answer', () => {
  const answers = { f_name: 'Sencha', f_note: 'Good' },
    sending = after({ ...first, answers, at: 1 }, [goOn, goOn])
  expect([sending.now.state, sending.did]).toEqual(['sending', [{ do: 'send', answers }]])
  const failed = after(sending.now, [{ is: 'sent', problem: 'No connection' }])
  expect(failed.now).toMatchObject({ state: 'filling', problem: 'No connection', answers })
  expect(after(failed.now, [goOn]).did).toHaveLength(1)
  expect(after(sending.now, [{ is: 'sent' }])).toMatchObject({ now: { state: 'sent', problem: undefined }, did: [] })
})
test('after sending, what the browser kept is forgotten, and the page goes where the form says', () => {
  const form = formWith({ next: 'https://example.com/' }),
    { did } = after({ ...first, state: 'sending' }, [{ is: 'sent' }], { form, keeps: true })
  expect(did).toEqual([{ do: 'forget' }, { do: 'go', to: 'https://example.com/' }])
})
test('another answer starts with what the address gives', () => {
  const model: Model = { ...first, answers: { f_name: 'x' }, previews: { x_1: 'blob:1' }, state: 'sent', at: 1 }
  expect(after(model, [{ is: 'start again' }], { start: { f_note: 'From the address' } })).toMatchObject({
    now: { answers: { f_note: 'From the address' }, previews: {}, state: 'filling', at: 0 },
    did: [{ do: 'let go', previews: ['blob:1'] }],
  })
})
test('answers are kept in the browser only while that is ticked', () => {
  const keeps = { keeps: true }
  expect(after(first, [says('f_name', 'a')], keeps).did).toEqual([])
  const on = after(first, [says('f_name', 'a'), { is: 'keep', on: true }, says('f_name', 'ab')], keeps)
  expect(on.did).toEqual([
    { do: 'keep', what: { answers: { f_name: 'a' }, names: {} } },
    { do: 'keep', what: { answers: { f_name: 'ab' }, names: {} } },
  ])
  expect(after(on.now, [{ is: 'keep', on: false }, says('f_name', 'b')], keeps).did).toEqual([{ do: 'forget' }])
  const unfinished = { answers: { f_name: 'kept' }, names: { r_1: 'Ada' } }
  expect(startWith({ f_name: 'given', f_note: 'given' }, unfinished)).toMatchObject({
    ...{ answers: { f_name: 'kept', f_note: 'given' }, names: { r_1: 'Ada' }, isKeeping: true },
  })
})
test('no more files are sent than the question takes, one question at a time', () => {
  const files = ['a', 'b', 'c'].map((name) => new File([name], name)),
    adding = after(first, [
      { is: 'add files', to: photo({}), files },
      { is: 'add files', to: photo({}), files },
    ])
  expect(adding.did).toEqual([
    { do: 'add files', field: 'f_photo', files: files.slice(0, 2), problems: ['Send at most 2 files'] },
  ])
  expect(after({ ...adding.now, answers: { f_name: 'a' } }, [goOn]).now.at).toBe(0)
  const done = after(adding.now, [
    { is: 'file added', field: 'f_photo', file: file('x_1'), preview: 'blob:1' },
    { is: 'file added', field: 'f_photo', file: file('x_2') },
    { is: 'files done', field: 'f_photo', problems: ['One is too large', 'One is broken'] },
  ]).now
  expect(done).toMatchObject({
    ...{ adding: undefined, previews: { x_1: 'blob:1' } },
    answers: { f_photo: [packFile(file('x_1')), packFile(file('x_2'))] },
    fileProblems: { f_photo: 'One is too large. One is broken' },
  })
  expect(after(done, [{ is: 'remove file', field: 'f_photo', file: file('x_1') }])).toMatchObject({
    ...{ now: { answers: { f_photo: [packFile(file('x_2'))] } }, did: [{ do: 'let go', previews: ['blob:1'] }] },
  })
})
