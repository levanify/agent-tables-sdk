import { expect, test } from 'vitest'
import { attempt, crm, fieldNamed, made } from './base.testing.ts'
import {
  base as baseShape,
  commentWords,
  fileOfBase,
  filesIn,
  type InboxItem,
  inboxText,
  isRefusal,
  packFile,
  threadsOf,
  undoOf,
  wroteIn,
} from './index.ts'
import { stored } from './schema.ts'

const file = (id: string, name = `${id}.png`) => ({ id: `x_${id}`, name, type: 'image/png', size: 10 })
const add = (parts: object) => ({ edit: 'addComment', table: 'People', record: 'r_ada', ...parts })
const refusal = (done: ReturnType<typeof attempt>) => (isRefusal(done) ? done.message : 'It was done')
const comments = (base: typeof crm) => threadsOf(base, 't_people', 'r_ada').flatMap((thread) => thread.comments)

test('a comment holds text, files or both, but not nothing', () => {
  const both = made(crm, add({ text: 'Look', files: [file('a'), packFile(file('b'))] })),
    [comment] = comments(both)
  expect(filesIn(comment?.files)).toEqual([file('a'), file('b')])
  const only = comments(made(crm, add({ files: [file('a')] })))
  expect(only).toMatchObject([{ text: '' }])
  expect(only.map((one) => commentWords(one, crm))).toEqual(['a.png'])
  expect(refusal(attempt(crm, add({ text: '  ' })))).toBe('Write something, or add a file')
  expect(refusal(attempt(crm, add({ files: [] })))).toBe('Write something, or add a file')
  expect(refusal(attempt(crm, add({ files: ['photo.png'] })))).toContain('These are no files')
  const many = Array.from({ length: 11 }, (_, at) => file(`n${at}`))
  expect(refusal(attempt(crm, add({ files: many })))).toContain('10')
  expect(comments(made(crm, add({ files: many.slice(1) })))[0]?.files).toHaveLength(10)
})
test('changing a comment adds and removes files, and leaves alone what is not named', () => {
  const base = made(crm, add({ text: 'Look', files: [file('a')] })),
    id = comments(base)[0]?.id
  const change = (from: typeof crm, parts: object) => attempt(from, { edit: 'changeComment', comment: id, ...parts })
  const changed = (from: typeof crm, parts: object) => {
    const done = change(from, parts)
    if (isRefusal(done)) throw new Error(done.message)
    return done
  }
  const more = changed(base, { files: [file('a'), file('b')] })
  expect(comments(more.base)).toMatchObject([{ text: 'Look', files: [packFile(file('a')), packFile(file('b'))] }])
  expect(comments(more.base)[0]?.edited).toBeDefined()
  expect(comments(changed(base, { text: 'Here' }).base)).toMatchObject([{ text: 'Here', files: [packFile(file('a'))] }])
  expect(comments(changed(base, { files: [] }).base)[0]).not.toHaveProperty('files')
  expect(refusal(change(base, { text: '', files: [] }))).toBe('Write something, or add a file')
  expect(refusal(change(base, { text: 'Look', files: [file('a')] }))).toBe('That changes nothing')
  const back = undoOf(more.base, more)
  expect(!isRefusal(back) && back.base).toEqual(base)
})
test('comments from before there were files open and change as they did', () => {
  const comment = {
    ...{ id: 'c_old', table: 't_people', record: 'r_ada', by: 'u_ann', byName: 'Ann', at: '2025-01-01T00:00:00.000Z' },
    ...{ text: 'Hello', done: false },
  }
  const { people: _people, ...saved } = crm,
    base = stored(baseShape)(JSON.parse(JSON.stringify({ ...saved, comments: { c_old: comment } })))
  expect(base.comments.c_old).toEqual(comment)
  const next = made(base, { edit: 'changeComment', comment: 'c_old', text: 'Hi' })
  expect(next.comments.c_old).toEqual({ ...comment, text: 'Hi', edited: expect.any(String) })
})
test('a base as a file, and a copy of a record, leave the files of comments behind', () => {
  const base = made(crm, add({ files: [file('a')] }))
  expect(JSON.stringify(fileOfBase('CRM', base))).not.toContain('x_a')
  const copied = made(base, { edit: 'duplicateRecords', table: 'People', records: [{ id: 'r_ada', as: 'r_copy' }] })
  expect(Object.values(copied.comments)).toHaveLength(1)
  const merged = made(base, {
    edit: 'mergeRecords',
    table: 'People',
    keep: 'r_bob',
    records: ['r_ada'],
  })
  expect(Object.values(merged.comments)).toMatchObject([{ record: 'r_bob', files: [packFile(file('a'))] }])
})
test('what a change wrote, with links at both ends', () => {
  const done = attempt(
    crm,
    { edit: 'setValues', table: 'People', records: [{ id: 'r_cy', values: { Company: 'Bolt', Deal: 5 } }] },
    { edit: 'addRecords', table: 'People', records: [{ id: 'r_dee', values: { Name: 'Dee' } }] },
    { edit: 'deleteRecords', table: 'People', records: ['r_bob'] },
  )
  if (isRefusal(done)) throw new Error(done.message)
  const company = fieldNamed(done.base, 'People', 'Company')
  const wrote = wroteIn(done.base, done.puts).map(({ record, field, isNew }) => ({ record, field, isNew }))
  expect(wrote).toContainEqual({ record: 'r_cy', field: company.id, isNew: false })
  expect(wrote).toContainEqual({ record: 'r_cy', field: fieldNamed(done.base, 'People', 'Deal').id, isNew: false })
  expect(wrote).toContainEqual({ record: 'r_bolt', field: company.kind === 'link' && company.mirror, isNew: false })
  expect(wrote).toContainEqual({ record: 'r_dee', field: fieldNamed(done.base, 'People', 'Name').id, isNew: true })
  expect(wrote.some(({ record }) => record === 'r_bob')).toBe(false)
})
test('each notification is one sentence', () => {
  const item: InboxItem = {
    ...{ id: 'i_1', kind: 'mention', at: '', read: false, who: ['Ben'], base: 'a_1', title: 'CRM' },
    ...{ table: 't_1', tableName: 'People', record: 'r_1', recordName: 'Ada', fields: [], more: 0 },
  }
  const said = (parts: Partial<InboxItem>) => inboxText({ ...item, ...parts })
  expect(said({})).toBe('Ben mentioned you on Ada')
  expect(said({ kind: 'reply' })).toBe('Ben answered in a thread on Ada')
  expect(said({ kind: 'comment' })).toBe('Ben commented on Ada')
  expect(said({ kind: 'assigned', fields: ['Owner'] })).toBe('Ben put you in Owner of Ada')
  expect(said({ kind: 'change', who: ['Ben', 'Cy'], fields: ['Stage', 'Deal'], more: 1 })).toBe(
    'Ben and Cy changed Stage and Deal of Ada and 1 more record',
  )
  expect(said({ kind: 'change', fields: ['A', 'B', 'C', 'D', 'E'], more: 12 })).toBe(
    'Ben changed A, B and 3 more fields of Ada and 12 more records',
  )
})
