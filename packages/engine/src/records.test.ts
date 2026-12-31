import { describe, expect, test } from 'vitest'
import { cell, textOf } from './cells.ts'
import { type RawEdit, undoOf } from './change.ts'
import { commentParts, threadsOf, withMentions } from './comments.ts'
import { describeBase, describeRecords } from './describe.ts'
import { duplicates } from './matches.ts'
import { type Base, base as baseShape, fieldsOf, inOrder, recordsOf } from './model.ts'
import { isRefusal } from './refusal.ts'
import { replaced } from './replace.ts'
import { stored } from './schema.ts'
import { attempt, changeFrom, crm, fieldNamed, made, tableNamed } from './testing.ts'
import { recordChange, touchedIn } from './trail.ts'
import { broughtBack, goneIn, trashName } from './trash.ts'

const shown = (base: Base, table: string, record: string, field: string): string => {
  const of = tableNamed(base, table),
    row = of.records[record]
  if (row === undefined) throw new Error(`No record ${record}`)
  const one = fieldNamed(base, table, field)
  return textOf(base, one, cell(base, of, row, one), of)
}
const column = (base: Base, table: string, field = 'Name') =>
  recordsOf(tableNamed(base, table)).map(({ id }) => shown(base, table, id, field))
const refusal = (result: object): string => (isRefusal(result) ? result.message : 'done')
const done = (base: Base, ...edits: readonly RawEdit[]) => {
  const result = attempt(base, ...edits)
  if (isRefusal(result)) throw new Error(result.message)
  return result
}
/** Takes everything that these edits deleted back out of the trash. */
const back = (base: Base, puts: ReturnType<typeof done>['puts'], places = goneIn(puts)) => {
  const result = broughtBack(
    base,
    places.map((place) => ({ place, puts })),
  )
  if (isRefusal(result)) throw new Error(result.message)
  return result
}
const commented = made(crm, { edit: 'addComment', table: 'People', record: 'r_ada', text: 'First' })
const linkBoss: RawEdit = {
  edit: 'addField',
  table: 'People',
  field: { id: 'f_boss', name: 'Boss', kind: 'link', table: 'People' },
}

describe('all of these edits', () => {
  const start = made(
      commented,
      linkBoss,
      { edit: 'addTemplate', id: 'e_1', table: 'People', name: 'Lead', values: { Stage: 'Lead' } },
      { edit: 'addForm', id: 'm_1', table: 'People', name: 'Ask us', questions: [{ field: 'Name' }] },
    ),
    [comment] = Object.keys(start.comments)
  test.each<RawEdit>([
    { edit: 'duplicateRecords', table: 'People', records: [{ id: 'r_ada' }] },
    { edit: 'duplicateTable', table: 'People' },
    { edit: 'duplicateField', table: 'People', field: 'Company' },
    { edit: 'mergeRecords', table: 'People', keep: 'r_bob', records: ['r_ada'] },
    { edit: 'upsertRecords', table: 'People', match: ['Name'], records: [{ values: { Name: 'Ada', Deal: 1 } }] },
    { edit: 'addTemplate', table: 'Companies', name: 'Shop', values: {}, linked: [{ field: 'People', values: {} }] },
    { edit: 'changeTemplate', table: 'People', template: 'Lead', name: 'New lead' },
    { edit: 'deleteTemplate', table: 'People', template: 'e_1' },
    { edit: 'addFromTemplate', table: 'People', template: 'Lead' },
    { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Me too', replyTo: comment },
    { edit: 'changeComment', comment, text: 'Second' },
    { edit: 'reactToComment', comment, with: 'love' },
    { edit: 'setCommentDone', comment, done: true },
    { edit: 'deleteForm', form: 'Ask us' },
  ])('$edit can be undone completely, and saved', (edit) => {
    const { base, puts } = done(start, edit)
    expect(base).not.toEqual(start)
    expect(stored(baseShape)(JSON.parse(JSON.stringify(base)))).toEqual(base)
    const undone = undoOf(base, { puts })
    if (isRefusal(undone)) throw new Error(undone.message)
    expect(undone.base).toEqual(start)
  })
  test('what is deleted is gone, and a comment can be done and open again', () => {
    expect(
      made(start, { edit: 'deleteTemplate', table: 'People', template: 'Lead' }).tables.t_people?.templates,
    ).toEqual({})
    expect(made(start, { edit: 'deleteForm', form: 'Ask us' }).forms).toEqual({})
    let base = commented
    for (const isDone of [true, false]) {
      base = made(base, { edit: 'setCommentDone', comment, done: isDone })
      expect(base.comments[comment ?? '']).toMatchObject({ done: isDone })
    }
  })
  test('a base from before templates, answers and reactions opens as it was', () => {
    const old = JSON.parse(JSON.stringify(commented))
    expect(old.tables.t_people).not.toHaveProperty('templates')
    expect(stored(baseShape)(old)).toEqual(old)
    expect(describeBase(commented).tables[1]).not.toHaveProperty('templates')
  })
})

describe('copies', () => {
  test('copied records come right after the last one, with the links at both ends', () => {
    const base = made(
      crm,
      { edit: 'duplicateRecords', table: 'People', records: [{ id: 'r_ada', as: 'r_ada2' }] },
      { edit: 'duplicateRecords', table: 'Companies', records: [{ id: 'r_acme', as: 'r_acme2' }] },
    )
    expect(column(base, 'People')).toEqual(['Ada', 'Ada', 'Bob', 'Cy'])
    expect(shown(base, 'People', 'r_ada2', 'Deal')).toBe('$100.10')
    expect(shown(base, 'Companies', 'r_acme', 'People')).toBe('Ada, Ada, Bob')
    expect(shown(base, 'Companies', 'r_acme2', 'People')).toBe('Ada, Ada, Bob')
    expect(recordsOf(tableNamed(base, 'People')).map(({ number }) => number)).toEqual([1, 4, 2, 3])
  })
  test('a copied table links to the same records of others, and inside it to its own copies', () => {
    const before = made(
      crm,
      linkBoss,
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Boss: 'Bob' } }] },
      { edit: 'addField', table: 'People', field: { name: 'Twice', kind: 'formula', formula: '{Deal} * 2' } },
      {
        edit: 'addView',
        table: 'People',
        name: 'Leads',
        filter: { rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
      },
    )
    const base = made(before, { edit: 'duplicateTable', table: 'People', id: 't_copy', name: 'Friends' })
    expect(inOrder(base.tables).map(({ name }) => name)).toEqual(['Companies', 'People', 'Friends'])
    const [ada, bob] = recordsOf(tableNamed(base, 'Friends'))
    if (ada === undefined || bob === undefined) throw new Error('No records')
    expect(ada.id).not.toBe('r_ada')
    expect(shown(base, 'Friends', ada.id, 'Company')).toBe('Acme')
    expect(shown(base, 'Friends', ada.id, 'Twice')).toBe('200.2')
    expect(shown(base, 'Companies', 'r_acme', 'Friends')).toBe('Ada, Bob')
    // Nothing changes at the end that was there.
    expect(shown(base, 'Companies', 'r_acme', 'People')).toBe('Ada, Bob')
    expect(cell(base, tableNamed(base, 'Friends'), ada, fieldNamed(base, 'Friends', 'Boss'))).toEqual([bob.id])
    expect(cell(base, tableNamed(base, 'Friends'), bob, fieldNamed(base, 'Friends', 'Boss (back)'))).toEqual([ada.id])
    expect(describeRecords(base, { table: 'Friends', view: 'Leads' }, 0, 9)).toMatchObject({ count: 1 })
    const changed = made(base, {
      edit: 'setValues',
      table: 'Friends',
      records: [{ id: ada.id, values: { Company: 'Bolt' } }],
    })
    expect(shown(changed, 'People', 'r_ada', 'Company')).toBe('Acme')
    expect(shown(changed, 'Companies', 'r_bolt', 'Friends')).toBe('Ada')
  })
  test('a table whose links are held by the other one is copied the same way, and can be copied empty', () => {
    const full = made(crm, { edit: 'duplicateTable', table: 'Companies', id: 't_full' }),
      [acme] = recordsOf(tableNamed(full, 'Companies copy'))
    expect(shown(full, 'Companies copy', acme?.id ?? '', 'People')).toBe('Ada, Bob')
    expect(shown(full, 'People', 'r_ada', 'Companies copy')).toBe('Acme')
    expect(shown(full, 'People', 'r_ada', 'Company')).toBe('Acme')
    const empty = made(crm, { edit: 'duplicateTable', table: 'Companies', records: false })
    expect(column(empty, 'Companies copy')).toEqual([])
    expect(fieldsOf(tableNamed(empty, 'Companies copy')).map(({ name }) => name)).toEqual(['Name', 'People'])
  })
  test('a field is copied beside itself, with or without its values', () => {
    const base = made(
      crm,
      { edit: 'duplicateField', table: 'People', field: 'Stage' },
      { edit: 'duplicateField', table: 'People', field: 'Stage', name: 'Next stage', values: false },
      { edit: 'duplicateField', table: 'Companies', field: 'People', name: 'Staff' },
    )
    expect(
      fieldsOf(tableNamed(base, 'People'))
        .map(({ name }) => name)
        .slice(0, 4),
    ).toEqual(['Name', 'Stage', 'Next stage', 'Stage copy'])
    expect(column(base, 'People', 'Stage copy')).toEqual(['Lead', 'Customer', ''])
    expect(column(base, 'People', 'Next stage')).toEqual(['', '', ''])
    expect(shown(base, 'Companies', 'r_acme', 'Staff')).toBe('Ada, Bob')
    expect(shown(base, 'People', 'r_ada', 'Company copy')).toBe('Acme')
  })
})

describe('templates', () => {
  const base = made(
    crm,
    {
      edit: 'addTable',
      name: 'Tasks',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Person', kind: 'link', table: 'People' },
      ],
    },
    {
      edit: 'addTemplate',
      table: 'People',
      name: 'New lead',
      values: { Stage: 'Lead', Company: 'Acme', Tags: ['VIP'], Active: true },
      linked: [
        { field: 'Tasks', values: { Name: 'Call' } },
        { field: 'Tasks', values: { Name: 'Send a quote' } },
      ],
    },
  )
  test('a record comes with the values, and with new records that link to it', () => {
    const next = made(base, {
      edit: 'addFromTemplate',
      table: 'People',
      template: 'new lead',
      id: 'r_new',
      values: { Name: 'Dot', Stage: 'Customer' },
    })
    expect(shown(next, 'People', 'r_new', 'Stage')).toBe('Customer')
    expect(shown(next, 'People', 'r_new', 'Company')).toBe('Acme')
    expect(shown(next, 'People', 'r_new', 'Tasks')).toBe('Call, Send a quote')
    expect(column(next, 'Tasks', 'Person')).toEqual(['Dot', 'Dot'])
  })
  test('agents read a template in the words they can write back', () => {
    const people = describeBase(base).tables.find(({ name }) => name === 'People') as {
      templates: [{ name: string; id: string }]
    }
    expect(people.templates).toMatchObject([
      {
        name: 'New lead',
        values: { Stage: 'Lead', Company: ['r_acme'], Tags: ['VIP'], Active: true },
        linked: [{ field: 'Tasks', values: { Name: 'Call' } }, {}],
      },
    ])
    const { name: _name, id: _id, ...parts } = people.templates[0]
    expect(refusal(attempt(base, { edit: 'addTemplate', table: 'People', name: 'Again', ...parts }))).toBe('done')
  })
  test('what is gone since then is left out', () => {
    const next = made(
      base,
      { edit: 'changeField', table: 'People', field: 'Stage', options: ['Customer'] },
      { edit: 'deleteField', table: 'People', field: 'Tags' },
      { edit: 'deleteRecords', table: 'Companies', records: ['r_acme'] },
      { edit: 'deleteTable', table: 'Tasks' },
      { edit: 'addFromTemplate', table: 'People', template: 'New lead', id: 'r_new' },
    )
    expect(shown(next, 'People', 'r_new', 'Active')).toBe('Yes')
    expect(shown(next, 'People', 'r_new', 'Stage')).toBe('')
    expect(JSON.stringify(describeBase(next))).toContain('"templates":[{')
    expect(
      refusal(attempt(next, { edit: 'changeTemplate', table: 'People', template: 'New lead', name: 'Lead' })),
    ).toBe('done')
  })
})

describe('duplicates', () => {
  const base = made(crm, {
    edit: 'addRecords',
    table: 'People',
    records: [
      { id: 'r_ada2', values: { Name: 'a DA ', Deal: 5, Company: 'Bolt', Tags: 'Press' } },
      { id: 'r_bob2', values: { Name: 'Bob', Active: true } },
    ],
  })
  const found = (fields: readonly string[], isLoose = false) => {
    const table = tableNamed(base, 'People')
    return duplicates(
      base,
      table,
      recordsOf(table),
      fields.map((name) => fieldNamed(base, 'People', name)),
      isLoose,
    ).map((group) => group.map(({ id }) => id))
  }
  test('records with the same values are found, exactly or without case and spaces', () => {
    expect(found(['Name'])).toEqual([['r_bob', 'r_bob2']])
    expect(found(['Name'], true)).toEqual([
      ['r_ada', 'r_ada2'],
      ['r_bob', 'r_bob2'],
    ])
    expect(found(['Name', 'Deal'], true)).toEqual([])
    // Blank is not a value that records can share.
    expect(found(['Stage'])).toEqual([])
  })
  test('a merge keeps the values picked, and moves links and comments', () => {
    const start = made(
      base,
      linkBoss,
      {
        edit: 'setValues',
        table: 'People',
        records: [
          { id: 'r_cy', values: { Boss: ['r_ada2'] } },
          { id: 'r_ada', values: { Boss: ['r_ada2'] } },
        ],
      },
      { edit: 'addComment', table: 'People', record: 'r_ada2', text: 'Hello' },
    )
    const next = made(start, {
      edit: 'mergeRecords',
      table: 'People',
      keep: 'r_ada',
      records: ['r_ada2'],
      take: { Deal: 'r_ada2' },
    })
    expect(column(next, 'People')).toEqual(['Ada', 'Bob', 'Cy', 'Bob'])
    expect(shown(next, 'People', 'r_ada', 'Deal')).toBe('$5.00')
    expect(shown(next, 'People', 'r_ada', 'Stage')).toBe('Lead')
    expect(shown(next, 'People', 'r_ada', 'Tags')).toBe('Press')
    expect(shown(next, 'People', 'r_ada', 'Company')).toBe('Acme, Bolt')
    expect(shown(next, 'People', 'r_cy', 'Boss')).toBe('Ada')
    expect(shown(next, 'People', 'r_ada', 'Boss')).toBe('')
    expect(threadsOf(next, 't_people', 'r_ada')).toMatchObject([{ comments: [{ text: 'Hello' }] }])
  })
  test('a merge at the end that does not hold the link moves it too', () => {
    const next = made(base, { edit: 'mergeRecords', table: 'Companies', keep: 'r_acme', records: ['r_bolt'] })
    expect(shown(next, 'Companies', 'r_acme', 'People')).toBe('Ada, Bob, a DA ')
    expect(shown(next, 'People', 'r_ada2', 'Company')).toBe('Acme')
  })
  test('a merge that makes no sense is refused', () => {
    const merge = (parts: object) =>
      refusal(attempt(base, { edit: 'mergeRecords', table: 'People', keep: 'r_ada', records: ['r_ada2'], ...parts }))
    expect(merge({ records: ['r_ada'] })).toContain('cannot be one of those that go')
    expect(merge({ take: { Deal: 'r_bob' } })).toContain('not one of the records to merge')
    expect(merge({ take: { Company: 'r_ada2' } })).toContain('all links are kept')
  })
})

describe('adding or updating by what matches', () => {
  const upsert = (records: readonly object[], match = ['Name'], base = crm, parts = {}) =>
    attempt(base, {
      edit: 'upsertRecords',
      table: 'People',
      match,
      records: records.map((values) => ({ values })),
      ...parts,
    })
  test('the record that matches is updated, and the others are added', () => {
    const next = upsert([
      { Name: 'Ada', Deal: 9 },
      { Name: 'Dot', Stage: 'Lead' },
    ])
    if (isRefusal(next)) throw new Error(next.message)
    expect(column(next.base, 'People')).toEqual(['Ada', 'Bob', 'Cy', 'Dot'])
    expect(column(next.base, 'People', 'Deal')).toEqual(['$9.00', '$1,200.20', '', ''])
    expect(shown(next.base, 'People', 'r_ada', 'Stage')).toBe('Lead')
  })
  test('several fields match together, a choice by its name, and a new option matches nothing', () => {
    const one = upsert([{ Name: 'Bob', Stage: 'customer', Deal: 1 }], ['Name', 'Stage'])
    if (isRefusal(one)) throw new Error(one.message)
    expect(column(one.base, 'People', 'Deal')).toEqual(['$100.10', '$1.00', ''])
    const two = upsert([{ Name: 'Bob', Stage: 'Won' }], ['Name', 'Stage'], crm, { newOptions: true })
    if (isRefusal(two)) throw new Error(two.message)
    expect(column(two.base, 'People', 'Stage')).toEqual(['Lead', 'Customer', '', 'Won'])
  })
  test('what cannot be told apart is refused, and nothing changes', () => {
    const twice = made(crm, { edit: 'addRecords', table: 'People', records: [{ values: { Name: 'Ada' } }] })
    expect(refusal(upsert([{ Name: 'Ada' }], ['Name'], twice))).toContain(
      'More than one record in People has this Name',
    )
    expect(refusal(upsert([{ Name: 'X' }, { Name: 'X' }]))).toContain('Records 1 and 2 are the same one')
    expect(refusal(upsert([{ Deal: 1 }]))).toContain('Give Name to match by')
    expect(refusal(upsert([{ Company: 'Acme' }], ['Company']))).toContain('cannot be matched by Company')
  })
})

test('finding and replacing shows what would change, and what cannot', () => {
  const table = tableNamed(crm, 'People'),
    look = (find: string, replace: string, parts = {}) =>
      replaced(crm, table, recordsOf(table), fieldsOf(table), { find, replace, ...parts }).map(
        ({ record, before, after, problem }) => [record, before, after, problem !== undefined],
      )
  expect(look('LEAD', 'Customer')).toEqual([['r_ada', 'Lead', 'Customer', false]])
  expect(look('LEAD', 'Customer', { matchCase: true })).toEqual([])
  expect(look('Lead', 'Won')).toEqual([['r_ada', 'Lead', 'Won', true]])
  expect(look('100.1', '$&')).toEqual([['r_ada', '100.1', '$&', true]])
  expect(look('2026-', '2027-')).toEqual([['r_ada', '2026-02-01', '2027-02-01', false]])
  expect(look('b', 'x', { whole: true })).toEqual([])
  expect(look('.', '')).toEqual([
    ['r_ada', '100.1', '1001', false],
    ['r_bob', '1200.2', '12002', false],
  ])
})

describe('comments', () => {
  const start = made(commented, { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Second' }),
    [first] = threadsOf(start, 't_people', 'r_ada')
  if (first === undefined) throw new Error('No thread')
  test('answers join the thread, also when its first comment is deleted', () => {
    let base = made(start, { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Yes', replyTo: first.id })
    const answer = threadsOf(base, 't_people', 'r_ada')[0]?.comments[1]
    base = made(base, { edit: 'addComment', table: 'People', record: 'r_ada', text: 'No', replyTo: answer?.id })
    const texts = (now: Base) =>
      threadsOf(now, 't_people', 'r_ada').map(({ comments }) => comments.map(({ text }) => text).sort())
    expect(texts(base)).toEqual([['First', 'No', 'Yes'], ['Second']])
    expect(texts(made(base, { edit: 'deleteComment', comment: first.id }))).toContainEqual(['No', 'Yes'])
    // A record says how many threads are open, not how many comments there are.
    expect(describeRecords(base, { table: 'People', ids: ['r_ada'] }, 0, 1)).toMatchObject({
      records: [{ comments: 2 }],
    })
    expect(
      refusal(attempt(base, { edit: 'addComment', table: 'People', record: 'r_bob', text: 'x', replyTo: first.id })),
    ).toContain('not on this record')
  })
  test('people react once with each, and take it back', () => {
    const on = { edit: 'reactToComment', comment: first.id, with: 'yes' },
      base = made(start, on, { ...on, with: 'love' }, on)
    expect(Object.values(base.comments[first.id]?.reactions ?? {}).map((one) => one.with)).toEqual(['yes', 'love'])
    expect(made(base, { ...on, on: false }).comments[first.id]?.reactions).not.toHaveProperty('yes_u_ann')
  })
  test('people are kept by ID and shown by the name they have now', () => {
    const people = [
      { id: 'u_1', name: 'Ann' },
      { id: 'u_2', name: 'Ann Lee' },
    ]
    const kept = withMentions('Hi @Ann Lee, ask @ann or @Anna. me@example.com', people)
    expect(kept).toBe('Hi <@u_2>, ask <@u_1> or @Anna. me@example.com')
    expect(
      commentParts(kept, (id) => (id === 'u_1' ? 'Annie' : undefined))
        .map(({ text }) => text)
        .join(''),
    ).toBe('Hi @somebody, ask @Annie or @Anna. me@example.com')
  })
})

describe('the history of a record', () => {
  const what = (base: Base, table: string, record: string, puts: ReturnType<typeof done>['puts']) => {
    const found = recordChange(base, tableNamed(base, table), record, changeFrom(puts))
    return found === undefined
      ? undefined
      : [found.what, ...found.fields.map(({ field, before, after }) => `${field}: ${before} > ${after}`)]
  }
  test('it says which fields changed from what to what, at both ends of a link', () => {
    const { base, puts } = done(
      crm,
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Stage: 'Lost', Deal: 1 } }] },
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Deal: 2, Company: 'Bolt' } }] },
    )
    expect(what(base, 'People', 'r_ada', puts)).toEqual([
      'changed',
      'Stage: Lead > Lost',
      'Deal: $100.10 > $2.00',
      'Company: Acme > Bolt',
    ])
    expect(what(base, 'Companies', 'r_bolt', puts)).toEqual(['changed', 'People:  > Ada'])
    expect(what(base, 'Companies', 'r_acme', puts)).toEqual(['changed', 'People: Ada > '])
    expect(what(base, 'People', 'r_bob', puts)).toBeUndefined()
    expect([...touchedIn(puts)].sort()).toEqual(['r_acme', 'r_ada', 'r_bolt'])
  })
  test('an amount with more decimals than its field shows is not rounded', () => {
    const plain = done(crm, { edit: 'addField', table: 'People', field: { name: 'Amount', kind: 'number' } }).base
    const { base, puts } = done(
      plain,
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Amount: 18.5, Deal: 1.255 } }] },
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Amount: 1021 } }] },
    )
    expect(what(base, 'People', 'r_ada', puts)).toEqual(['changed', 'Deal: $100.10 > $1.255', 'Amount:  > 1,021'])
    const back = done(base, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Amount: 18.5 } }],
    })
    expect(what(back.base, 'People', 'r_ada', back.puts)).toEqual(['changed', 'Amount: 1,021 > 18.5'])
  })
  test('coming, going and moving are told apart', () => {
    const gone = done(crm, { edit: 'deleteRecords', table: 'People', records: ['r_bob'] })
    expect(what(gone.base, 'People', 'r_bob', gone.puts)?.[0]).toBe('deleted')
    const table = done(crm, { edit: 'deleteTable', table: 'People' }),
      undone = undoOf(table.base, table)
    if (isRefusal(undone)) throw new Error(undone.message)
    expect(what(undone.base, 'People', 'r_bob', undone.puts)).toContain('Name:  > Bob')
    const moved = done(crm, { edit: 'moveRecords', table: 'People', records: ['r_cy'], before: 'r_ada' })
    expect(touchedIn(moved.puts)).toEqual([])
  })
})

describe('the trash', () => {
  test('a record comes back with its values, links and comments', () => {
    const { base, puts } = done(commented, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] })
    expect(goneIn(puts)).toEqual(['tables/t_people/records/r_ada'])
    expect(trashName(base, { place: 'tables/t_people/records/r_ada', puts })).toEqual({
      kind: 'record',
      name: 'Ada',
      table: 'People',
    })
    const result = back(base, puts)
    expect(result.base).toEqual(commented)
    expect(result.missing).toEqual([])
  })
  test('the rest comes back when a record, an option or a number is gone, and it says what is missing', () => {
    const { base, puts } = done(crm, { edit: 'deleteRecords', table: 'People', records: ['r_bob', 'r_cy'] })
    const later = made(
      base,
      { edit: 'deleteRecords', table: 'Companies', records: ['r_acme'] },
      { edit: 'changeField', table: 'People', field: 'Stage', options: ['Lead'] },
      { edit: 'addRecords', table: 'People', records: [{ values: { Name: 'New' } }] },
    )
    const result = back(later, puts)
    expect(column(result.base, 'People')).toContain('Bob')
    expect(shown(result.base, 'People', 'r_bob', 'Deal')).toBe('$1,200.20')
    expect(result.missing).toEqual([
      'Stage of Bob, because the field has changed since then',
      '1 record that Bob linked to in Company',
    ])
    const numbers = recordsOf(tableNamed(result.base, 'People')).map(({ number }) => number)
    expect(new Set(numbers).size).toBe(numbers.length)
  })
  test('a field comes back with its values, and a link with both ends', () => {
    const { base, puts } = done(
      crm,
      { edit: 'deleteField', table: 'People', field: 'Stage' },
      { edit: 'deleteField', table: 'Companies', field: 'People' },
    )
    expect(goneIn(puts)).toHaveLength(2)
    const renamed = made(base, { edit: 'addField', table: 'People', field: { name: 'Stage', kind: 'text' } }),
      result = back(renamed, puts)
    expect(column(result.base, 'People', 'Stage 2')).toEqual(['Lead', 'Customer', ''])
    expect(shown(result.base, 'Companies', 'r_acme', 'People')).toBe('Ada, Bob')
    expect(shown(result.base, 'People', 'r_ada', 'Company')).toBe('Acme')
  })
  test('a table comes back with its records, forms, workflows and the links to it', () => {
    const start = made(
      commented,
      { edit: 'addForm', table: 'People', name: 'Ask us' },
      { edit: 'addWorkflow', table: 'People', name: 'W', steps: [] },
    )
    const { base, puts } = done(start, { edit: 'deleteTable', table: 'People' })
    expect(goneIn(puts)).toEqual(['tables/t_people'])
    expect(back(base, puts).base).toEqual(start)
  })
  test('a table comes back without the link to a table that is gone, and together they are whole', () => {
    const first = done(crm, { edit: 'deleteTable', table: 'People' }),
      second = done(first.base, { edit: 'deleteTable', table: 'Companies' })
    const alone = back(second.base, first.puts)
    expect(alone.missing).toEqual(['The link Company of People, because the table it led to is gone'])
    expect(column(alone.base, 'People')).toEqual(['Ada', 'Bob', 'Cy'])
    const both = broughtBack(second.base, [
      { place: 'tables/t_companies', puts: second.puts },
      { place: 'tables/t_people', puts: first.puts },
    ])
    if (isRefusal(both)) throw new Error(both.message)
    expect(both.base).toEqual(crm)
    expect(both.missing).toEqual([])
  })
  test('something in a deleted table waits for the table, and nothing comes back twice', () => {
    const record = done(crm, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] }),
      table = done(record.base, { edit: 'deleteTable', table: 'People' }),
      item = { place: 'tables/t_people/records/r_ada', puts: record.puts }
    expect(refusal(broughtBack(table.base, [item]))).toContain('Bring that back first')
    const both = broughtBack(table.base, [item, { place: 'tables/t_people', puts: table.puts }])
    if (isRefusal(both)) throw new Error(both.message)
    expect(both.base).toEqual(crm)
    expect(refusal(broughtBack(crm, [item]))).toContain('not in the trash')
  })
  test('undoing an import leaves the whole table in the trash, not an empty one', () => {
    const added = done(
      crm,
      { edit: 'addTable', id: 't_new', name: 'New', fields: [{ name: 'Name', kind: 'text' }] },
      { edit: 'addRecords', table: 'New', records: [{ id: 'r_1', values: { Name: 'One' } }] },
    )
    const undone = undoOf(added.base, added)
    if (isRefusal(undone)) throw new Error(undone.message)
    expect(goneIn(undone.puts)).toEqual(['tables/t_new'])
    expect(back(undone.base, undone.puts).base).toEqual(added.base)
  })
  test('a view comes back', () => {
    const start = made(crm, { edit: 'addView', table: 'People', name: 'Lanes', kind: 'kanban' }),
      { base, puts } = done(start, { edit: 'deleteView', table: 'People', view: 'Lanes' })
    expect(back(base, puts).base).toEqual(start)
  })
})

describe('with people, limits and notes of changes', () => {
  const people = { u_ann: { id: 'u_ann', name: 'Ann' }, u_bo: { id: 'u_bo', name: 'Bo' } }
  const set = (id: string, values: object): RawEdit => ({
    edit: 'setValues',
    table: 'People',
    records: [{ id, values }],
  })
  const base = made(
    { ...crm, people },
    { edit: 'addField', table: 'People', field: { name: 'Email', kind: 'email', unique: true } },
    { edit: 'addField', table: 'People', field: { name: 'Owner', kind: 'person' } },
    { edit: 'addField', table: 'People', field: { name: 'Edited by', kind: 'changedBy' } },
    { edit: 'addField', table: 'People', field: { name: 'Mentor', kind: 'link', table: 'Companies', single: true } },
    set('r_ada', { Email: 'ada@example.com', Owner: ['Bo'], Mentor: ['r_acme'] }),
    set('r_bob', { Mentor: ['r_bolt'] }),
  )
  test('a copy leaves out what only one record may have, and says who made it', () => {
    const next = made(base, { edit: 'duplicateRecords', table: 'People', records: [{ id: 'r_ada', as: 'r_two' }] })
    expect(shown(next, 'People', 'r_two', 'Email')).toBe('')
    expect(shown(next, 'People', 'r_two', 'Owner')).toBe('Bo')
    expect(tableNamed(next, 'People').records.r_two?.by).toBe('u_ann')
  })
  test('merging keeps one link where only one fits, and notes the change', () => {
    const next = made(base, { edit: 'mergeRecords', table: 'People', keep: 'r_bob', records: ['r_ada'] })
    expect(shown(next, 'People', 'r_bob', 'Mentor')).toBe('Bolt')
    expect(shown(next, 'People', 'r_bob', 'Email')).toBe('ada@example.com')
    expect(shown(next, 'People', 'r_bob', 'Edited by')).toBe('Ann')
    // The same from the side that does not hold the links.
    const mirror = fieldsOf(tableNamed(base, 'Companies')).findLast(({ kind }) => kind === 'link')
    const one = made(
      crm,
      { edit: 'addField', table: 'Companies', field: { name: 'Buyer', kind: 'link', table: 'People' } },
      { edit: 'setValues', table: 'Companies', records: [{ id: 'r_acme', values: { Buyer: ['r_ada'] } }] },
      { edit: 'setValues', table: 'Companies', records: [{ id: 'r_bolt', values: { Buyer: ['r_bob'] } }] },
    )
    expect(mirror).toBeDefined()
    const buys = fieldsOf(tableNamed(one, 'People')).findLast(({ kind }) => kind === 'link')
    const single = made(one, { edit: 'changeField', table: 'People', field: buys?.id, single: true })
    const merged = made(single, { edit: 'mergeRecords', table: 'People', keep: 'r_bob', records: ['r_ada'] })
    expect(shown(merged, 'People', 'r_bob', buys?.name ?? '')).toBe('Bolt')
    expect(shown(merged, 'Companies', 'r_acme', 'Buyer')).toBe('')
  })
  test('what comes back from the trash keeps to the limits, and people who are gone from the base are left out', () => {
    const gone = done(base, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] })
    const taken = made(gone.base, set('r_bob', { Email: 'ada@example.com' }))
    const items = goneIn(gone.puts).map((place) => ({ place, puts: gone.puts }))
    expect(refusal(broughtBack(taken, items))).toContain('no two may have the same')
    const without = broughtBack({ ...gone.base, people: { u_ann: people.u_ann } }, items)
    if (isRefusal(without)) throw new Error(without.message)
    expect(shown(without.base, 'People', 'r_ada', 'Owner')).toBe('')
    expect(without.missing.join()).toContain('Owner')
  })
})
