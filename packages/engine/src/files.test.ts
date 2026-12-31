import { expect, test } from 'vitest'
import { ann, attempt, fieldNamed, made, tableNamed } from './base.testing.ts'
import { cell, textOf } from './cells.ts'
import { idsFrom } from './change.ts'
import { writeCsv } from './csv.ts'
import { describeBase, describeRecords } from './describe.ts'
import { aboutContent, cleanName, filesIn, filesNamed, type HeldFile, packFile } from './files.ts'
import { openForm } from './forms.ts'
import { type Base, base as baseShape, emptyBase } from './model.ts'
import { query } from './query.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'
import type { Json } from './tree.ts'
import { carryOut } from './workflows.ts'

const photo: HeldFile = { id: 'x_photo', name: 'Zebra.png', type: 'image/png', size: 1234, width: 80, height: 60 },
  contract: HeldFile = { id: 'x_contract', name: 'contract.pdf', type: 'application/pdf', size: 99 }
const people = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_people',
    name: 'People',
    fields: [
      { name: 'Name', kind: 'text' },
      { id: 'f_files', name: 'Papers', kind: 'files' },
      { id: 'f_notes', name: 'Notes', kind: 'text' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'People',
    records: [
      { id: 'r_ada', values: { Name: 'Ada', Papers: [photo, contract], Notes: 'old.png' } },
      { id: 'r_bob', values: { Name: 'Bob' } },
      { id: 'r_cy', values: { Name: 'Cy', Papers: [contract] } },
    ],
  },
)
const rowOf = (base: Base, id = 'r_ada', table = 'People') => {
  const row = tableNamed(base, table).records[id]
  if (row === undefined) throw new Error(`No record ${id}`)
  return row
}
const papers = (base: Base) =>
  filesIn(cell(base, tableNamed(base, 'People'), rowOf(base), fieldNamed(base, 'People', 'Papers')))
const set = (value: unknown) => ({
  edit: 'setValues',
  table: 'People',
  records: [{ id: 'r_ada', values: { Papers: value } }],
})

test('a cell keeps files small, in order and once, and gives them back as they were written', () => {
  expect(papers(people)).toEqual([photo, contract])
  // The base is still what it was before there were files: texts in lists.
  expect(stored(baseShape)(JSON.parse(JSON.stringify(people)))).toEqual(people)
  const read = describeRecords(people, { table: 'People', ids: ['r_ada'] }, 0, 10)
  if (isRefusal(read)) throw new Error(read.message)
  expect(read.records[0]?.values).toMatchObject({ Papers: [photo, contract] })
  // What was read can be written: other order, other name, one twice.
  const next = made(people, set([contract, { ...photo, name: 'Horse.png' }, contract]))
  expect(papers(next).map(({ name }) => name)).toEqual(['contract.pdf', 'Horse.png'])
  expect(papers(made(next, set([])))).toEqual([])
})
test('only files go in a files field', () => {
  for (const wrong of ['photo.png', packFile(photo), ['photo.png'], [{ name: 'a.png' }], [{ ...photo, id: 'r_1' }], 5])
    expect(isRefusal(attempt(people, set(wrong)))).toBe(true)
  const many = Array.from({ length: 101 }, (_, at) => ({ ...photo, id: `x_${at}` }))
  expect(attempt(people, set(many))).toMatchObject({ refused: 'too_large' })
})
test('files are found, sorted, filtered and exported by their names', () => {
  const table = tableNamed(people, 'People'),
    names = (asked: Parameters<typeof query>[2]) => query(people, table, asked).map(({ id }) => id)
  expect(textOf(people, fieldNamed(people, 'People', 'Papers'), [packFile(photo), packFile(contract)])).toBe(
    'Zebra.png, contract.pdf',
  )
  expect(names({ search: 'zebra' })).toEqual(['r_ada'])
  expect(names({ search: 'x_photo' })).toEqual([])
  expect(names({ filter: { match: 'all', rules: [{ field: 'f_files', test: 'empty' }] } })).toEqual(['r_bob'])
  expect(
    names({ filter: { match: 'all', rules: [{ field: 'f_files', test: 'contains', value: 'CONTRACT' }] } }),
  ).toEqual(['r_ada', 'r_cy'])
  expect(names({ sorts: [{ field: 'f_files', down: false }] })).toEqual(['r_cy', 'r_ada', 'r_bob'])
  expect(writeCsv(people, table, query(people, table, {}))).toBe(
    'Name,Papers,Notes\r\nAda,"Zebra.png, contract.pdf",old.png\r\nBob,,\r\nCy,contract.pdf,\r\n',
  )
  const formula = made(people, set([{ ...photo, name: '=HYPERLINK("x").png' }]))
  expect(writeCsv(formula, table, [rowOf(formula)])).toContain(`"'=HYPERLINK`)
})
test('another kind of field becomes files and the other way round without surprises', () => {
  const text = made(people, { edit: 'changeField', table: 'People', field: 'Papers', kind: 'text' })
  expect(rowOf(text).values.f_files).toBe('Zebra.png, contract.pdf')
  const files = made(people, { edit: 'changeField', table: 'People', field: 'Notes', kind: 'files' })
  expect(rowOf(files).values.f_notes).toBeUndefined()
})
test('a gallery shows a cover, and outlives the field it came from', () => {
  const view = (base: Base) =>
    Object.values(tableNamed(base, 'People').views).find(({ name }) => name === 'Faces') ?? undefined
  const add = { edit: 'addView', table: 'People', name: 'Faces', kind: 'gallery' }
  const shown = made(people, add)
  expect(view(shown)?.cover).toBe('f_files')
  expect(describeBase(shown).tables[0]?.views[1]).toMatchObject({ cover: 'Papers' })
  expect(view(made(people, { ...add, cover: null }))?.cover).toBeUndefined()
  const change = (parts: object) => ({ edit: 'changeView', table: 'People', view: 'Faces', ...parts })
  expect(view(made(shown, change({ hidden: ['Notes'] })))?.cover).toBe('f_files')
  expect(view(made(shown, change({ cover: null })))?.cover).toBeUndefined()
  expect(attempt(shown, change({ cover: 'Name' }))).toMatchObject({ refused: 'invalid' })
  for (const after of [
    { edit: 'deleteField', table: 'People', field: 'Papers' },
    { edit: 'changeField', table: 'People', field: 'Papers', kind: 'text' },
  ])
    expect(view(made(shown, after, change({ name: 'Faces', hidden: ['Notes'] })))?.cover).toBeUndefined()
})
test('a form asks for files only when told to, also when a field came to hold them later', () => {
  const form = { edit: 'addForm', id: 'm_ask', table: 'People', name: 'Ask', open: true }
  const asked = (base: Base) => {
    const open = openForm(base, 'm_ask')
    if (isRefusal(open)) throw new Error(open.message)
    return Object.values(open.table.fields).map(({ name }) => name)
  }
  expect(asked(made(people, { ...form, questions: [{ field: 'Papers' }] }))).toEqual(['Papers'])
  const asking = made(people, form)
  expect(asked(asking)).toEqual(['Name', 'Notes'])
  const later = made(
    asking,
    {
      edit: 'changeForm',
      form: 'Ask',
      questions: [{ field: 'Notes' }, { field: 'Name', when: { field: 'Notes', test: 'filled' } }],
    },
    { edit: 'changeField', table: 'People', field: 'Notes', kind: 'files' },
  )
  expect(asked(later)).toEqual(['Name'])
  expect(asked(made(later, { edit: 'changeForm', form: 'Ask', name: 'Ask us' }))).toEqual(['Name'])
})
test('a workflow copies files from one record to another', () => {
  const base = made(
    people,
    {
      edit: 'addTable',
      name: 'Archive',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Kept', kind: 'files' },
      ],
    },
    {
      edit: 'addWorkflow',
      id: 'w_keep',
      table: 'People',
      name: 'Keep',
      steps: [{ kind: 'add', table: 'Archive', values: { Name: { from: 'Name' }, Kept: { from: 'Papers' } } }],
    },
  )
  const [workflow] = Object.values(base.workflows)
  if (workflow === undefined) throw new Error('No workflow')
  const context = { ...ann, id: idsFrom('files'), now: '2026-01-05T10:00:00.000Z' },
    { base: after } = carryOut(base, { workflow, records: ['r_ada'] }, context)
  const [row] = Object.values(tableNamed(after, 'Archive').records)
  expect(filesIn(row?.values[fieldNamed(after, 'Archive', 'Kept').id])).toEqual([photo, contract])
})
test('every file that a base names is found, and nothing else is taken for one', () => {
  expect(filesNamed(people as unknown as Json).map(({ id }) => id)).toEqual(['x_photo', 'x_contract', 'x_contract'])
  expect(filesNamed({ a: ['{"id":"x_1"', '{"id":"x_1"}', 'x_1', packFile(photo)], b: packFile(photo) })).toEqual([
    photo,
  ])
})

test('names are safe to save under and to put in a header', () => {
  expect(cleanName('../../etc/passwd')).toBe('..-..-etc-passwd')
  expect(cleanName('a\r\nSet-Cookie: x=1\u0000.png')).toBe('aSet-Cookie: x=1.png')
  // Shown, this would read as "photoexe.png".
  expect(cleanName('photo\u202Egnp.exe')).toBe('photognp.exe')
  expect(cleanName(' \t ')).toBe('file')
  expect(cleanName('..')).toBe('file')
  expect(cleanName(`${'é'.repeat(300)}.pdf`)).toMatch(/^é{196}\.pdf$/)
  expect(() => encodeURIComponent(cleanName(`half \uD83D.png`))).not.toThrow()
  expect(() => encodeURIComponent(cleanName(`${'😀'.repeat(150)}x`))).not.toThrow()
})
test('content decides what is a picture, and how large it is', () => {
  const bytes = (...parts: readonly (string | readonly number[])[]) =>
    Uint8Array.from(
      parts.flatMap((part) => (typeof part === 'string' ? [...part].map((one) => one.charCodeAt(0)) : part)),
    )
  const png = bytes('\x89PNG\r\n\x1A\n', [0, 0, 0, 13], 'IHDR', [0, 0, 1, 0, 0, 0, 0, 200])
  expect(aboutContent(png, 'evil.html')).toEqual({ type: 'image/png', width: 256, height: 200 })
  expect(aboutContent(bytes('GIF89a', [3, 0, 2, 0]), 'a')).toEqual({ type: 'image/gif', width: 3, height: 2 })
  const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc2, 0, 11, 8, 0, 60, 0, 80, 3])
  expect(aboutContent(jpeg, 'a')).toEqual({ type: 'image/jpeg', width: 80, height: 60 })
  const webp = bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, 0, 0, 0, 0, 79, 0, 0, 59, 0, 0])
  expect(aboutContent(webp, 'a')).toEqual({ type: 'image/webp', width: 80, height: 60 })
  expect(aboutContent(png.subarray(0, 12), 'a')).toEqual({ type: 'image/png' })
  expect(aboutContent(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), 'a')).toEqual({ type: 'image/jpeg' })
  // A name cannot make a picture, and nothing is ever called a page.
  for (const name of ['photo.png', 'photo.svg', 'page.html', 'page'])
    expect(aboutContent(bytes('<svg onload="alert(1)">'), name).type).toBe('application/octet-stream')
  expect(aboutContent(bytes('%PDF-1.7'), 'Contract.PDF').type).toBe('application/pdf')
})
