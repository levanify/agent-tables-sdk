import { describe, expect, test } from 'vitest'
import { attempt, crm, fieldNamed, made } from './base.testing.ts'
import { baseFromFile, fileOfBase } from './base-file.ts'
import { describeBase } from './describe.ts'
import { mended } from './edits/forms.ts'
import { embedCode } from './embedding.ts'
import { type HeldFile, packFile } from './files.ts'
import { areOffered, findOffered } from './form-links.ts'
import { type Answers, asked, openForm, prefilled, submission } from './forms.ts'
import { type Base, base as baseShape, type Form } from './model.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'

const id = (name: string) => fieldNamed(base, 'People', name).id
const base = made(crm, {
  edit: 'addField',
  table: 'People',
  field: { id: 'f_cv', name: 'CV', kind: 'files' },
})
const form = (questions: readonly object[], parts = {}) => ({
  edit: 'addForm',
  id: 'm_ask',
  table: 'People',
  name: 'Ask us',
  open: true,
  questions,
  ...parts,
})
const opened = (base: Base) => {
  const open = openForm(base, 'm_ask')
  if (isRefusal(open)) throw new Error(open.message)
  return open
}
const headings = (base: Base, answers: Answers) =>
  asked(opened(base), answers).pages.map((blocks) =>
    blocks.map(({ section, questions }) => [section?.heading, ...questions.map(({ field }) => field.name)]),
  )
const file = (parts: Partial<HeldFile> = {}): string =>
  packFile({ id: 'x_1', name: 'cv.pdf', type: 'application/pdf', size: 9, ...parts })

describe('conditions on sections and pages', () => {
  const won = { field: 'Stage', test: 'is', value: 'Customer' },
    asking = made(
      base,
      form([
        { field: 'Name' },
        { field: 'Stage' },
        { heading: 'Money', page: true, when: won },
        { field: 'Deal', required: true },
        { heading: 'Dates' },
        { field: 'Next call' },
        { heading: 'Rest', page: true },
        { field: 'Active' },
        { heading: 'Extras', when: { match: 'any', rules: [{ field: 'Active', test: 'filled' }] } },
        { field: 'Tags' },
      ]),
    ),
    customer = { [id('Name')]: 'Ada', [id('Stage')]: 'Customer' }

  test('a page is skipped with everything on it, and a section with its questions', () => {
    expect(headings(asking, { [id('Name')]: 'Ada' })).toEqual([[[undefined, 'Name', 'Stage']], [['Rest', 'Active']]])
    expect(headings(asking, { ...customer, [id('Active')]: true })).toEqual([
      [[undefined, 'Name', 'Stage']],
      [
        ['Money', 'Deal'],
        ['Dates', 'Next call'],
      ],
      [
        ['Rest', 'Active'],
        ['Extras', 'Tags'],
      ],
    ])
  })
  test('answers to questions that were not shown are not taken, nor needed', () => {
    const sent = { [id('Name')]: 'Ada', [id('Deal')]: 5, [id('Next call')]: '2026-01-01', [id('Tags')]: ['VIP'] }
    expect(submission(opened(asking), sent)).toMatchObject({ records: [{ values: { [id('Name')]: 'Ada' } }] })
    expect(JSON.stringify(submission(opened(asking), sent))).not.toContain('2026-01-01')
    expect(submission(opened(asking), customer)).toMatchObject({ message: 'Deal: This one is needed' })
  })
  test('a condition asks only about questions before it, and goes when its question goes', () => {
    expect(attempt(base, form([{ heading: 'Money', when: won }, { field: 'Stage' }]))).toMatchObject({
      message: 'Money can only depend on a question before it',
    })
    const less = made(asking, { edit: 'deleteField', table: 'People', field: 'Stage' })
    expect(headings(less, {})).toHaveLength(3)
    const changed = made(less, { edit: 'changeForm', form: 'Ask us', name: 'Ask' }).forms.m_ask as Form
    expect(changed.questions.find((item) => 'heading' in item && item.heading === 'Money')).not.toHaveProperty('when')
  })
  test('agents read them in names, and can write back what they read', () => {
    const [said] = describeBase(asking).forms
    expect(said?.questions[2]).toEqual({ heading: 'Money', text: '', page: true, when: won })
    const again = attempt(asking, { edit: 'changeForm', form: 'Ask us', questions: said?.questions })
    expect(again).toMatchObject({ refused: 'no_change' })
    const read = baseFromFile(JSON.parse(JSON.stringify(fileOfBase('Copy', asking))), 'u_ben')
    expect(isRefusal(read)).toBe(false)
  })
})

describe('questions for files', () => {
  const asking = (parts = {}) => made(base, form([{ field: 'Name' }, { field: 'CV', ...parts }]))
  const wrong = (parts: object, ...files: readonly string[]) =>
    asked(opened(asking(parts)), { [id('Name')]: 'Ada', f_cv: files }).wrong.f_cv
  test('it says how many and which kinds', () => {
    expect(wrong({}, file(), file({ id: 'x_2', name: 'a.exe', type: 'application/octet-stream' }))).toBeUndefined()
    expect(wrong({ most: 1 }, file(), file({ id: 'x_2' }))).toBe('Send only one file')
    expect(wrong({ takes: 'pdf' }, file({ name: 'a.txt', type: 'text/plain' }))).toBe('a.txt is not a PDF')
    expect(wrong({ takes: 'pictures' }, file())).toBe('cv.pdf is not a picture')
    expect(wrong({ takes: 'pictures' }, file({ type: 'image/png' }))).toBeUndefined()
    expect(wrong({ required: true })).toBe('This one is needed')
    expect(describeBase(asking({ takes: 'pdf', most: 2 })).forms[0]?.questions[1]).toEqual({
      field: 'CV',
      required: false,
      takes: 'pdf',
      most: 2,
    })
  })
  test('it cannot be hidden, and other fields take no such settings', () => {
    expect(attempt(base, form([{ field: 'CV', hidden: true }]))).toMatchObject({ refused: 'invalid' })
    expect(attempt(base, form([{ field: 'Name', takes: 'pdf' }]))).toMatchObject({
      message: 'Name does not hold files',
    })
    expect(prefilled(opened(asking()), [['prefill_CV', file()]])).toEqual({})
  })
})

describe('questions for links', () => {
  const company = id('Company')
  const asking = (base: Base, parts = {}) =>
    made(base, form([{ field: 'Name' }, { field: 'Company', names: true }], parts))
  test('they need a setting that says what strangers will see, and are never asked by themselves', () => {
    expect(attempt(base, form([{ field: 'Company' }]))).toMatchObject({
      message: expect.stringContaining('Set "names" to true if anyone with the link to the form may search'),
    })
    const { questions: _all, ...plain } = form([])
    expect(headings(made(base, plain), {})[0]?.[0]).not.toContain('Company')
    const old = asking(base),
      { names: _names, ...question } = (old.forms.m_ask as Form).questions[1] as Record<string, unknown>
    const without = {
      ...old,
      forms: { m_ask: { ...(old.forms.m_ask as Form), questions: [question] } },
    } as unknown as Base
    expect(asked(opened(without), {}).questions).toEqual([])
    expect(findOffered(without, without.forms.m_ask as Form, company, '')).toMatchObject({ refused: 'not_there' })
  })
  test('the form shows nothing about the other table, and finds only what the picker offers', () => {
    const picky = asking(
        made(base, {
          edit: 'changeField',
          table: 'People',
          field: 'Company',
          filter: { rules: [{ field: 'Name', test: 'isNot', value: 'Bolt' }] },
        }),
      ),
      ask = picky.forms.m_ask as Form
    expect(JSON.stringify(opened(picky))).not.toMatch(/Bolt|Acme|Companies|t_companies/)
    expect(findOffered(picky, ask, company, 'o')).toEqual({ records: [], more: false })
    expect(findOffered(picky, ask, company, 'AC')).toEqual({ records: [{ id: 'r_acme', name: 'Acme' }], more: false })
    expect(areOffered(picky, ask, company, ['r_acme'])).toBe(true)
    for (const other of ['r_bolt', 'r_nobody']) expect(areOffered(picky, ask, company, [other])).toBe(false)
    expect(findOffered(picky, ask, id('Name'), '')).toMatchObject({ refused: 'not_there' })
  })
  test('a search gives a few names and says that there are more', () => {
    const many = Array.from({ length: 30 }, (_, at) => ({ values: { Name: `Shop ${at}` } })),
      full = asking(made(base, { edit: 'addRecords', table: 'Companies', records: many })),
      found = findOffered(full, full.forms.m_ask as Form, company, 'shop')
    expect(found).toMatchObject({ more: true })
    expect(!isRefusal(found) && found.records).toHaveLength(20)
  })
  test('a record that can take no further link is not offered', () => {
    const back = Object.values(base.tables.t_companies?.fields ?? {}).find(({ kind }) => kind === 'link')?.id
    const alone = made(
      base,
      { edit: 'setValues', table: 'People', records: [{ id: 'r_bob', values: { Company: null } }] },
      { edit: 'changeField', table: 'Companies', field: back, single: true },
    )
    const ask = asking(alone)
    expect(findOffered(ask, ask.forms.m_ask as Form, company, '')).toMatchObject({ records: [{ name: 'Bolt' }] })
  })
  test('the answer is a list of records, and nothing can depend on it', () => {
    const open = opened(asking(base)),
      wrong = (answer: Answers[string]) => asked(open, { [company]: answer }).wrong[company]
    expect(submission(open, { [company]: ['r_acme'] })).toMatchObject({
      records: [{ values: { [company]: ['r_acme'] } }],
    })
    for (const bad of ['Acme', ['Acme'], [1], { id: 'r_acme' }]) expect(wrong(bad)).toBe('Choose from the list')
    const rule = { field: 'Company', test: 'filled' }
    expect(
      attempt(
        base,
        form([
          { field: 'Company', names: true },
          { field: 'Name', when: rule },
        ]),
      ),
    ).toMatchObject({
      message: 'Name cannot depend on a link, only on other questions',
    })
    const items = [
      { field: company, required: false, names: true },
      { field: id('Name'), required: true, when: { field: company, test: 'filled' as const } },
    ]
    expect(mended(base, 't_people', items)[1]).toEqual({ field: id('Name'), required: true })
  })
})

test('an open form tells nobody what fields start with, which templates there are, or what the table is called', () => {
  const secret = made(
    base,
    { edit: 'addField', table: 'People', field: { name: 'Source', kind: 'text', default: 'Bought list' } },
    { edit: 'addTemplate', table: 'People', name: 'Cold call', values: { Name: 'Nobody' } },
    form([{ field: 'Source' }]),
  )
  expect(JSON.stringify(opened(secret))).not.toMatch(/Bought list|Cold call|People/)
})
test('forms from before all this still open', () => {
  const old = { ...made(base, form([{ field: 'Name' }, { heading: 'More' }, { field: 'Deal' }])) },
    read = stored(baseShape)(JSON.parse(JSON.stringify(old)))
  expect(read.forms).toEqual(old.forms)
  expect(headings(read, {})).toEqual([
    [
      [undefined, 'Name'],
      ['More', 'Deal'],
    ],
  ])
})
test('the code for another site holds a name safely', () => {
  const code = embedCode('https://tables.test/form/a_1/m_1', 'Ask "us" <b>')
  expect(code).toContain('src="https://tables.test/form/a_1/m_1" title="Ask &quot;us&quot; &lt;b&gt;"')
  expect(code).toContain("origin !== 'https://tables.test'")
})
