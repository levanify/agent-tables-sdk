import { Result } from 'effect'
import { describe, expect, test } from 'vitest'
import { ann, attempt, changeFrom, crm, fieldNamed, made, tableNamed, worked } from './base.testing.ts'
import { cell, nameOf, textOf } from './cells.ts'
import { idsFrom, request, undoOf } from './change.ts'
import { readCsv, tableFromCsv, writeCsv } from './csv.ts'
import { describeBase, describeRecords, summary } from './describe.ts'
import { due } from './due.ts'
import { edits } from './edits/all.ts'
import { asked, openForm, submission } from './forms.ts'
import { LocalCopy } from './local-copy.ts'
import { type Base, base as baseShape, emptyBase, fieldsOf, recordsOf } from './model.ts'
import { groups, query } from './query.ts'
import { isRefusal } from './refusal.ts'
import { stored, strictly } from './schema.ts'
import { meet } from './tree.ts'
import { carryOut } from './workflows.ts'

const shown = (base: Base, table: string, record: string, field: string): string => {
  const of = tableNamed(base, table),
    row = of.records[record]
  if (row === undefined) throw new Error('No record')
  const one = fieldNamed(base, table, field)
  return textOf(base, one, cell(base, of, row, one), of)
}
const refusal = (result: ReturnType<typeof attempt>): string => (isRefusal(result) ? result.message : 'done')
const names = (base: Base, table: string, ask: object = {}) => {
  const found = describeRecords(base, { table, ...ask }, 0, 100)
  if (isRefusal(found)) throw new Error(found.message)
  return found.records.map(({ values }) => values.Name)
}

describe('records', () => {
  test('values are read the way people and agents write them', () => {
    expect(shown(crm, 'People', 'r_ada', 'Deal')).toBe('$100.10')
    expect(shown(crm, 'People', 'r_bob', 'Deal')).toBe('$1,200.20')
    expect(shown(crm, 'People', 'r_bob', 'Stage')).toBe('Customer')
    expect(shown(crm, 'People', 'r_bob', 'Tags')).toBe('VIP, Press')
    expect(shown(crm, 'People', 'r_cy', 'Active')).toBe('Yes')
    expect(recordsOf(tableNamed(crm, 'People')).map(({ number }) => number)).toEqual([1, 2, 3])
  })
  test('what does not fit is refused with the choices there are', () => {
    const set = (values: object) =>
      refusal(attempt(crm, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values }] }))
    expect(set({ Stage: 'Won' })).toContain('"Lead", "Customer", "Lost"')
    expect(set({ Deal: 'lots' })).toContain('needs a number')
    expect(set({ 'Next call': '2026-02-30' })).toContain('2026-01-31')
    expect(set({ Phone: '1' })).toContain('There is no field "Phone"')
    expect(set({ Company: 'Nobody Ltd' })).toContain('no record "Nobody Ltd" in Companies')
  })
  test('new options can be made on the way', () => {
    const base = made(crm, {
      edit: 'addRecords',
      table: 'People',
      newOptions: true,
      records: [{ id: 'r_dot', values: { Name: 'Dot', Stage: 'Won' } }, { values: { Name: 'Eve', Stage: 'won' } }],
    })
    expect(shown(base, 'People', 'r_dot', 'Stage')).toBe('Won')
    expect(fieldNamed(base, 'People', 'Stage')).toMatchObject({ options: [{}, {}, {}, { name: 'Won' }] })
  })
  test('a link shows and can be written at both ends', () => {
    expect(shown(crm, 'Companies', 'r_acme', 'People')).toBe('Ada, Bob')
    const base = made(crm, {
      edit: 'setValues',
      table: 'Companies',
      records: [{ id: 'r_acme', values: { People: ['r_bob', 'r_cy'] } }],
    })
    expect(shown(base, 'People', 'r_ada', 'Company')).toBe('')
    expect(shown(base, 'People', 'r_cy', 'Company')).toBe('Acme')
    const without = made(base, { edit: 'deleteRecords', table: 'People', records: ['r_bob'] })
    expect(shown(without, 'Companies', 'r_acme', 'People')).toBe('Cy')
  })
  test('records move before others, however often', () => {
    let base = crm
    for (let round = 0; round < 200; round++)
      base = made(base, {
        edit: 'moveRecords',
        table: 'People',
        records: [round % 2 === 0 ? 'r_cy' : 'r_bob'],
        before: round % 2 === 0 ? 'r_bob' : 'r_cy',
      })
    expect(names(base, 'People')).toEqual(['Ada', 'Bob', 'Cy'])
    expect(
      names(made(base, { edit: 'moveRecords', table: 'People', records: ['r_ada'], before: null }), 'People'),
    ).toEqual(['Bob', 'Cy', 'Ada'])
  })
})

describe('fields', () => {
  test('formulas, rollups and counts follow the records', () => {
    const base = made(
      crm,
      {
        edit: 'addField',
        table: 'Companies',
        field: { name: 'Pipeline', kind: 'rollup', link: 'People', field: 'Deal', how: 'sum' },
      },
      {
        edit: 'addField',
        table: 'Companies',
        field: { name: 'Contacts', kind: 'rollup', link: 'People', how: 'count' },
      },
      { edit: 'addField', table: 'Companies', field: { name: 'Who', kind: 'rollup', link: 'People', field: 'Name' } },
      {
        edit: 'addField',
        table: 'Companies',
        field: { name: 'Size', kind: 'formula', formula: 'IF({Pipeline} > 1000, "Big " & {Contacts}, "Small")' },
      },
    )
    expect(shown(base, 'Companies', 'r_acme', 'Pipeline')).toBe('$1,300.30')
    expect(shown(base, 'Companies', 'r_acme', 'Who')).toBe('Ada, Bob')
    expect(shown(base, 'Companies', 'r_acme', 'Size')).toBe('Big 2')
    expect(shown(base, 'Companies', 'r_bolt', 'Size')).toBe('Small')
    const renamed = made(base, { edit: 'changeField', table: 'Companies', field: 'Pipeline', name: 'Total' })
    expect(JSON.stringify(describeBase(renamed))).toContain('IF({Total} > 1000')
    expect(shown(renamed, 'Companies', 'r_acme', 'Size')).toBe('Big 2')
  })
  test('formulas that need themselves end, and wrong ones are refused', () => {
    const add = (formula: string) =>
      attempt(crm, { edit: 'addField', table: 'People', field: { id: 'f_x', name: 'X', kind: 'formula', formula } })
    const result = add('{Deal} * 2 + 1')
    if (isRefusal(result)) throw new Error(result.message)
    const loop = made(result.base, { edit: 'changeField', table: 'People', field: 'X', formula: '{X} + 1' })
    expect(shown(loop, 'People', 'r_ada', 'X')).toBe('1')
    expect(refusal(add('{Nope} + 1'))).toContain('no field "Nope"')
    expect(refusal(add('FOO(1)'))).toContain('no function FOO')
    expect(refusal(add('1 +'))).toContain('stops too early')
    expect(refusal(add('(1'))).toContain('not closed')
  })
  test.each([
    ['2 + 3 * 4 - 1', '13'],
    ['(2 + 3) * -2', '-10'],
    ['0.1 + 0.2', '0.3'],
    ['1 / 0', ''],
    ['ROUND(1.005, 2)', '1.01'],
    ['DAYS("2026-03-01", "2026-02-01")', '28'],
    ['ADDDAYS("2026-12-30", 3)', '2027-01-02'],
    ['UPPER(LEFT("abcdef", 2)) & "-" & LEN("four")', 'AB-4'],
    ['IF(AND(1 < 2, NOT(3 = 4)), "yes", "no")', 'yes'],
    ['"a {b} \\"c\\""', 'a {b} "c"'],
    ['10 >= 9', 'true'],
  ])('%s is %s', (formula, answer) => {
    const base = made(crm, { edit: 'addField', table: 'People', field: { name: 'X', kind: 'formula', formula } })
    expect(shown(base, 'People', 'r_ada', 'X')).toBe(answer)
  })
  test('what is worked out has no digits that come from the way computers add', () => {
    const base = made(
      crm,
      { edit: 'addField', table: 'People', field: { name: 'X', kind: 'formula', formula: '30 * 0.09' } },
      { edit: 'addField', table: 'People', field: { name: 'Y', kind: 'formula', formula: '1 / 3' } },
    )
    const people = tableNamed(base, 'People')
    expect(writeCsv(base, people, recordsOf(people).slice(0, 1), fieldsOf(people).slice(-2))).toBe(
      'X,Y\r\n2.7,0.333333333333333\r\n',
    )
  })
  test('a field becomes another kind and keeps what fits', () => {
    const text = made(crm, { edit: 'changeField', table: 'People', field: 'Stage', kind: 'text' })
    expect(shown(text, 'People', 'r_ada', 'Stage')).toBe('Lead')
    const again = made(text, { edit: 'changeField', table: 'People', field: 'Stage', kind: 'choice' })
    expect(fieldNamed(again, 'People', 'Stage')).toMatchObject({ options: [{ name: 'Lead' }, { name: 'Customer' }] })
    const number = made(text, { edit: 'changeField', table: 'People', field: 'Stage', kind: 'number' })
    expect(shown(number, 'People', 'r_ada', 'Stage')).toBe('')
  })
  test('deleting a link takes both ends, and undo brings the values back', () => {
    const done = attempt(crm, { edit: 'deleteField', table: 'Companies', field: 'People' })
    if (isRefusal(done)) throw new Error(done.message)
    expect(fieldsOf(tableNamed(done.base, 'People')).map(({ name }) => name)).not.toContain('Company')
    const back = undoOf(done.base, done)
    if (isRefusal(back)) throw new Error(back.message)
    expect(back.base).toEqual(crm)
  })
  test('the field that names the records stays', () => {
    expect(refusal(attempt(crm, { edit: 'deleteField', table: 'People', field: 'Name' }))).toContain(
      'Put another field first',
    )
  })
})

describe('changes', () => {
  const everything: readonly { readonly edit: string; readonly [part: string]: unknown }[] = [
    {
      edit: 'addTable',
      name: 'Tasks',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Person', kind: 'link', table: 'People' },
      ],
    },
    { edit: 'changeTable', table: 'People', name: 'Contacts', before: 'Companies' },
    { edit: 'deleteTable', table: 'Companies' },
    { edit: 'addField', table: 'People', field: { name: 'Boss', kind: 'link', table: 'People' } },
    { edit: 'changeField', table: 'People', field: 'Deal', kind: 'text', before: 'Stage' },
    { edit: 'deleteField', table: 'People', field: 'Tags' },
    {
      edit: 'addRecords',
      table: 'Companies',
      records: [{ values: { Name: 'New', People: ['r_cy'] } }],
      before: 'r_acme',
    },
    {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Tags: null, Deal: 5, Company: 'Bolt' } }],
    },
    { edit: 'moveRecords', table: 'People', records: ['r_cy'], before: 'r_ada' },
    { edit: 'deleteRecords', table: 'People', records: ['r_ada', 'r_cy'] },
    { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Hello' },
    { edit: 'addView', table: 'People', name: 'Lanes', kind: 'kanban' },
    { edit: 'changeView', table: 'People', view: 'All records', sorts: [{ field: 'Name', down: true }] },
    { edit: 'addForm', table: 'People', name: 'Ask us', open: true },
    {
      edit: 'addDashboard',
      name: 'All',
      widgets: [{ title: 'Deals', kind: 'bars', table: 'People', by: 'Stage', measure: { how: 'sum', field: 'Deal' } }],
    },
    { edit: 'addWorkflow', name: 'W', table: 'People', steps: [{ kind: 'set', values: { Stage: 'Lead' } }] },
  ]
  test.each(everything.map((one) => [one.edit, one] as const))(
    '%s can be undone completely, and saved',
    (_name, one) => {
      const start = made(crm, { edit: 'addComment', table: 'People', record: 'r_ada', text: 'First' }),
        done = attempt(start, one)
      if (isRefusal(done)) throw new Error(done.message)
      expect(stored(baseShape)(JSON.parse(JSON.stringify(done.base)))).toEqual(done.base)
      const back = undoOf(done.base, done)
      if (isRefusal(back)) throw new Error(back.message)
      expect(back.base).toEqual(start)
    },
  )
  test('every edit has an example with an input that fits', () => {
    for (const { name, input, example } of edits) expect(Result.isSuccess(strictly(input)(example)), name).toBe(true)
    expect(new Set(edits.map(({ name }) => name)).size).toBe(edits.length)
  })
  test('a batch happens completely or not at all, and says which edit is wrong', () => {
    const result = attempt(crm, { edit: 'addTable', name: 'Tasks' }, { edit: 'deleteTable', table: 'Nope' })
    expect(refusal(result)).toContain('Edit 2 of 2: There is no table "Nope"')
  })
  test('undo is refused once somebody built on it', () => {
    const done = attempt(crm, {
      edit: 'addRecords',
      table: 'People',
      records: [{ id: 'r_new', values: { Name: 'New' } }],
    })
    if (isRefusal(done)) throw new Error(done.message)
    const later = made(done.base, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_new', values: { Deal: 1 } }],
    })
    expect(undoOf(later, done)).toMatchObject({ refused: 'changed_since' })
  })
  test('two changes meet only at the same place or inside each other', () => {
    const at = (path: string) => [{ at: path, before: null, after: 1 }]
    expect(meet(at('tables/t_1/records/r_1/values/f_1'), at('tables/t_1/records/r_1/values/f_2'))).toBe(false)
    expect(meet(at('tables/t_1/records/r_1/values/f_1'), at('tables/t_1/records/r_1'))).toBe(true)
    expect(meet(at('tables/t_1'), at('tables/t_1/records/r_1'))).toBe(true)
    expect(meet(at('tables/t_1'), at('tables/t_10/records/r_1'))).toBe(false)
  })
  test('IDs that are not IDs never reach the base', () => {
    for (const id of ['__proto__', 't_a/b', 'constructor'])
      expect(refusal(attempt(crm, { edit: 'addTable', id, name: 'Bad' }))).toContain('cannot be an ID')
    expect(
      refusal(attempt(crm, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada/values', values: {} }] })),
    ).toContain('no record')
  })
  test('a page keeps its own edits on top of what others change', () => {
    const copy = new LocalCopy(crm, 0, { id: ann.by, name: ann.byName }, 'owner')
    const mine = copy.edit('mine-1', 'Rename', [
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada L.' } }] },
    ])
    if (isRefusal(mine)) throw new Error(mine.message)
    const theirs = attempt(crm, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Deal: 7 } }] })
    if (isRefusal(theirs)) throw new Error(theirs.message)
    copy.take(changeFrom(theirs.puts, 1))
    expect(shown(copy.base, 'People', 'r_ada', 'Name')).toBe('Ada L.')
    expect(shown(copy.base, 'People', 'r_ada', 'Deal')).toBe('$7.00')
    const saved = request(theirs.base, mine.edits, { id: idsFrom('mine-1'), now: '', ...ann }, 'owner')
    if (isRefusal(saved)) throw new Error(saved.message)
    copy.take({ ...changeFrom(saved.puts, 2), changeId: 'mine-1' })
    expect(copy.waiting).toEqual([])
    expect(copy.base).toEqual(saved.base)
  })
})

describe('views', () => {
  const where = (field: string, test: string, value?: unknown) => ({
    filter: { match: 'all', rules: [{ field, test, ...(value === undefined ? {} : { value }) }] },
  })
  test.each([
    [where('Stage', 'is', 'lead'), ['Ada']],
    [where('Stage', 'anyOf', ['Lead', 'Customer']), ['Ada', 'Bob']],
    [where('Stage', 'isNot', 'Lead'), ['Bob', 'Cy']],
    [where('Deal', 'more', 100.1), ['Bob']],
    [where('Next call', 'atLeast', '2026-01-01'), ['Ada']],
    [where('Next call', 'less', 'today+36500'), ['Ada', 'Cy']],
    [where('Company', 'empty'), ['Cy']],
    [where('Company', 'is', 'Acme'), ['Ada', 'Bob']],
    [where('Active', 'is', false), ['Ada', 'Bob']],
    [where('Tags', 'contains', 'vip'), ['Bob']],
    [{ search: 'acme' }, ['Ada', 'Bob']],
    [{ sorts: [{ field: 'Next call', down: true }] }, ['Ada', 'Cy', 'Bob']],
    [{ ids: ['r_cy'] }, ['Cy']],
  ])('%j finds %j', (ask, found) => {
    expect(names(crm, 'People', ask)).toEqual(found)
  })
  test('a view brings its filter, order and hidden fields', () => {
    const base = made(crm, {
      edit: 'addView',
      table: 'People',
      name: 'Deals',
      ...where('Deal', 'filled'),
      sorts: [{ field: 'Deal', down: true }],
      hidden: ['Tags'],
    })
    expect(names(base, 'People', { view: 'Deals' })).toEqual(['Bob', 'Ada'])
    expect(JSON.stringify(describeRecords(base, { table: 'People', view: 'Deals' }, 0, 9))).not.toContain('VIP')
    const gone = made(
      base,
      { edit: 'deleteField', table: 'People', field: 'Deal' },
      { edit: 'changeView', table: 'People', view: 'Deals', name: 'Everybody' },
    )
    expect(names(gone, 'People', { view: 'Everybody' })).toEqual(['Ada', 'Bob', 'Cy'])
  })
  test('groups keep the order of the options and put blanks last', () => {
    const table = tableNamed(crm, 'People'),
      split = (field: string) =>
        groups(crm, table, query(crm, table, {}), fieldNamed(crm, 'People', field)).map(({ name, rows }) => [
          name,
          rows.map(({ id }) => nameOf(crm, table, id)),
        ])
    expect(split('Stage')).toEqual([
      ['Lead', ['Ada']],
      ['Customer', ['Bob']],
      ['Lost', []],
      ['', ['Cy']],
    ])
    expect(split('Company')).toEqual([
      ['Acme', ['Ada', 'Bob']],
      ['', ['Cy']],
    ])
    expect(split('Tags')).toEqual([
      ['VIP', ['Bob']],
      ['Press', ['Bob']],
      ['', ['Ada', 'Cy']],
    ])
  })
  test('sums come with their groups', () => {
    expect(summary(crm, { table: 'People', by: 'Company', measure: { how: 'sum', field: 'Deal' } })).toEqual({
      records: 3,
      value: 1300.3,
      groups: [
        { Company: 'Acme', records: 2, value: 1300.3 },
        { Company: null, records: 1, value: 0 },
      ],
    })
  })
})

describe('forms', () => {
  const base = made(crm, {
    edit: 'addForm',
    id: 'm_1',
    table: 'People',
    name: 'Ask us',
    open: true,
    questions: [
      { field: 'Name', required: true },
      { field: 'Stage' },
      { field: 'Deal', required: true, when: { field: 'Stage', test: 'is', value: 'Customer' } },
    ],
  })
  const open = openForm(base, 'm_1')
  if (isRefusal(open)) throw new Error(open.message)
  const id = (name: string) => fieldNamed(base, 'People', name).id
  test('nobody outside sees records or other fields', () => {
    expect(JSON.stringify(open)).not.toMatch(/Ada|Next call/)
  })
  test('a question waits for the answer it depends on', () => {
    expect(asked(open, { [id('Name')]: 'Z' }).questions).toHaveLength(2)
    expect(submission(open, { [id('Name')]: 'Z', [id('Stage')]: 'Customer' })).toMatchObject({
      message: 'Deal: This one is needed',
    })
    const edit = submission(open, {
      [id('Name')]: 'Z',
      [id('Stage')]: 'Customer',
      [id('Deal')]: '9',
      [id('Active')]: true,
    })
    if (isRefusal(edit)) throw new Error(edit.message)
    const next = made(base, edit)
    expect(names(next, 'People')).toContain('Z')
    expect(
      names(next, 'People', { filter: { match: 'all', rules: [{ field: 'Active', test: 'is', value: true }] } }),
    ).toEqual(['Cy'])
  })
  test('a closed form is not there', () => {
    expect(openForm(made(base, { edit: 'changeForm', form: 'Ask us', open: false }), 'm_1')).toMatchObject({
      refused: 'not_there',
    })
  })
})

test('workflows see what came to match, and write with it', () => {
  const base = made(
    crm,
    {
      edit: 'addTable',
      name: 'Tasks',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Person', kind: 'link', table: 'People' },
        { name: 'Due', kind: 'date' },
      ],
    },
    {
      edit: 'addWorkflow',
      name: 'Onboard',
      table: 'People',
      when: 'matches',
      filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Customer' }] },
      steps: [
        { kind: 'set', values: { Active: true } },
        { kind: 'add', table: 'Tasks', values: { Name: { from: 'Name' }, Person: { record: true }, Due: 'today+7' } },
      ],
    },
  )
  const change = (records: object[]) => {
    const done = attempt(base, { edit: 'setValues', table: 'People', records })
    if (isRefusal(done)) throw new Error(done.message)
    return { ...done, found: due(base, done.base, { puts: done.puts, via: 'web' }) }
  }
  expect(change([{ id: 'r_bob', values: { Deal: 1 } }]).found).toEqual([])
  const { base: after, found } = change([{ id: 'r_ada', values: { Stage: 'Customer' } }])
  expect(found).toMatchObject([{ workflow: { name: 'Onboard' }, records: ['r_ada'] }])
  const [first] = found
  if (first === undefined) throw new Error('Nothing is due')
  const next = carryOut(after, first, { id: idsFrom('onboard'), now: '', ...ann }).base
  expect(shown(next, 'People', 'r_ada', 'Active')).toBe('Yes')
  expect(shown(next, 'People', 'r_ada', 'Tasks')).toBe('Ada')
  expect(describeRecords(next, { table: 'Tasks' }, 0, 5)).toMatchObject({
    records: [{ values: { Due: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10) } }],
  })
})

describe('CSV', () => {
  test('a file becomes a table with fitting kinds', () => {
    const text =
      'Name;Age;Since;Kind;Code\r\n"Ann ""A""";31;2024-01-02;x;007\nBen;4.5;2024-02-03;X;008\nCy;;;x;009\nDot;1;2024-01-01;y;010\nEd;1;2024-01-01;y;011\nFi;1;2024-01-01;y;012\n'
    const edits = tableFromCsv('Staff', 't_staff', text)
    if (isRefusal(edits)) throw new Error(edits.message)
    const base = made(emptyBase, ...edits)
    expect(fieldsOf(tableNamed(base, 'Staff')).map(({ kind }) => kind)).toEqual([
      'text',
      'number',
      'date',
      'choice',
      'text',
    ])
    expect(names(base, 'Staff')[0]).toBe('Ann "A"')
    expect(fieldNamed(base, 'Staff', 'Age')).toMatchObject({ decimals: 1 })
  })
  test('what goes out comes back the same, and never runs as a formula', () => {
    const base = made(crm, {
        edit: 'addRecords',
        table: 'People',
        records: [{ values: { Name: '=HYPERLINK("x")\n,', Deal: -5 } }],
      }),
      table = tableNamed(base, 'People'),
      text = writeCsv(base, table, recordsOf(table)),
      rows = readCsv(text)
    expect(rows[1]?.slice(0, 4)).toEqual(['Ada', 'Lead', '100.1', '2026-02-01'])
    expect(text).toContain('"\'=HYPERLINK(""x"")\n,"')
    expect(rows[4]?.[0]).toBe('=HYPERLINK("x")\n,')
    expect(rows[4]?.[2]).toBe('-5')
  })
})

test('large tables stay quick', () => {
  const records = Array.from({ length: 5_000 }, (_, at) => ({
    values: { Name: `Person ${at}`, Deal: at, Stage: at % 2 === 0 ? 'Lead' : 'Lost' },
  }))
  let base = crm
  for (let round = 0; round < 8; round++) base = made(base, { edit: 'addRecords', table: 'People', records })
  const started = worked()
  base = made(base, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Deal: 1 } }] })
  const edited = worked() - started
  expect(names(base, 'People', { search: 'person 4999', sorts: [{ field: 'Deal', down: true }] })).toHaveLength(8)
  const all = worked() - started
  console.log(`40,000 records: one edit ${Math.round(edited)} ms, search and sort ${Math.round(all - edited)} ms`)
  expect(all).toBeLessThan(5_000)
})
