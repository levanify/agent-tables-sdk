import { describe, expect, test } from 'vitest'
import { attempt, crm, fieldNamed, made, tableNamed, worked } from './base.testing.ts'
import { undoOf } from './change.ts'
import { describeBase, describeRecords } from './describe.ts'
import { type Base, base as baseShape, inOrder, type SummaryKind, type View } from './model.ts'
import { type Branch, branches, query } from './query.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'
import { summariesFor, summaryOf, summaryText } from './summaries.ts'
import { colorsIn, fieldsIn, groupsOf } from './views.ts'

const refusal = (result: ReturnType<typeof attempt>): string => (isRefusal(result) ? result.message : 'done')
const viewNamed = (base: Base, name = 'All records'): View => {
  const view = inOrder(tableNamed(base, 'People').views).find((one) => one.name === name)
  if (view === undefined) throw new Error(`No view ${name}`)
  return view
}
const change = (parts: object, view = 'All records') => ({ edit: 'changeView', table: 'People', view, ...parts })
/** What an agent reads about a view. */
const told = (base: Base, name = 'All records') =>
  describeBase(base)
    .tables.find((table) => table.name === 'People')
    ?.views.find((view) => view.name === name)
const id = (name: string) => fieldNamed(crm, 'People', name).id
const where = (field: string, test: string, value?: unknown) => ({
  filter: { rules: [{ field, test, ...(value === undefined ? {} : { value }) }] },
})

const everything = {
  groups: [
    { field: 'Stage', down: true },
    { field: 'Company', down: false },
  ],
  hideEmptyGroups: true,
  rowHeight: 'tall',
  colorBy: {
    conditions: [
      { filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] }, color: 'red' },
      {
        filter: { match: 'any', rules: [{ field: 'Deal', test: 'more', value: 1000 }] },
        color: 'green',
        field: 'Deal',
      },
    ],
  },
  summaries: { Deal: 'sum', 'Next call': 'earliest' },
  frozen: 2,
  fieldOrder: ['Tags', 'Deal'],
  locked: true,
}

describe('settings of a view', () => {
  test('an agent reads back what it set, and can write that again', () => {
    const base = made(crm, change(everything))
    expect(told(base)).toMatchObject(everything)
    expect(stored(baseShape)(JSON.parse(JSON.stringify(base)))).toEqual(base)
    const { id: _id, ...read } = told(base) ?? {}
    const copy = made(crm, { edit: 'addView', table: 'People', ...read, name: 'Again' })
    expect(told(copy, 'Again')).toMatchObject(everything)
  })
  test('what is not named stays, and null takes away', () => {
    const base = made(
      crm,
      change({ ...everything, locked: false }),
      change({ rowHeight: 'short', summaries: { Deal: null, Name: 'filled' } }),
    )
    const { locked: _locked, ...rest } = everything
    expect(told(base)).not.toHaveProperty('locked')
    expect(told(base)).toMatchObject({
      ...rest,
      rowHeight: 'short',
      summaries: { Name: 'filled', 'Next call': 'earliest' },
    })
    expect(told(made(base, change({ colorBy: null, groups: [], hideEmptyGroups: false })))).not.toHaveProperty('groups')
  })
  test.each([
    [{ summaries: { Name: 'sum' } }, 'Name has no sum. It has empty'],
    [{ summaries: { Nope: 'sum' } }, 'no field "Nope"'],
    [{ colorBy: { field: 'Deal' } }, 'has no colors'],
    [{ groups: [{ field: 'Stage' }, { field: 'Stage' }] }, 'only once'],
    [{ groups: ['Name', 'Stage', 'Deal', 'Tags'].map((field) => ({ field })) }, 'groups'],
    [{ frozen: -1 }, 'frozen'],
  ])('%j is refused', (parts, why) => {
    expect(refusal(attempt(crm, change(parts)))).toContain(why)
  })
  test('deleted fields and options leave a view that works and can be changed', () => {
    const set = made(crm, change({ ...everything, locked: false }))
    for (const field of ['Stage', 'Deal', 'Next call', 'Company', 'Tags']) {
      const gone = made(set, { edit: 'deleteField', table: 'People', field }),
        table = tableNamed(gone, 'People'),
        view = viewNamed(gone)
      expect(groupsOf(table, view).every((one) => table.fields[one.field] !== undefined)).toBe(true)
      const color = colorsIn(gone, table, view)
      for (const row of Object.values(table.records)) color(row)
      // A condition whose field is gone colors nothing, and not everything.
      if (field === 'Stage')
        expect(Object.values(table.records).map((row) => color(row))).toEqual([undefined, undefined, undefined])
      const next = made(gone, change({ rowHeight: 'medium' }))
      expect(JSON.stringify(told(next)), field).not.toMatch(/f_/)
      expect(JSON.stringify(viewNamed(next)), field).not.toContain(id(field))
    }
    const without = made(set, { edit: 'changeField', table: 'People', field: 'Stage', options: ['Customer'] })
    expect(told(made(without, change({ rowHeight: 'medium' })))).toMatchObject({ rowHeight: 'medium' })
    const text = made(
      made(crm, change({ colorBy: { field: 'Stage' }, summaries: { Deal: 'sum' } })),
      { edit: 'changeField', table: 'People', field: 'Stage', kind: 'text' },
      { edit: 'changeField', table: 'People', field: 'Deal', kind: 'text' },
    )
    expect(told(text)).not.toHaveProperty('colorBy')
    expect(told(text)).not.toHaveProperty('summaries')
    made(text, change({ name: 'Fine' }))
  })
})

describe('groups', () => {
  const tree = (all: readonly Branch[]): readonly unknown[] =>
    all.map(({ name, rows, inside }) => [name, inside.length === 0 ? rows.map((row) => row.id) : tree(inside)])
  const split = (base: Base, by: readonly { field: string; down?: boolean }[], withEmpty = false) => {
    const table = tableNamed(base, 'People'),
      sorts = by.map(({ field, down = false }) => ({ field: fieldNamed(base, 'People', field).id, down }))
    return tree(branches(base, table, query(base, table, {}), sorts, withEmpty))
  }
  test('groups in groups, each its own way, with blanks last', () => {
    const base = made(crm, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_cy', values: { Stage: 'Lead', Company: 'Bolt' } }],
    })
    expect(
      split(base, [{ field: 'Stage', down: true }, { field: 'Company', down: true }, { field: 'Active' }]),
    ).toEqual([
      ['Customer', [['Acme', [['', ['r_bob']]]]]],
      [
        'Lead',
        [
          ['Bolt', [['Yes', ['r_cy']]]],
          ['Acme', [['', ['r_ada']]]],
        ],
      ],
    ])
    expect(split(crm, [{ field: 'Deal', down: true }]).map((one) => (one as [string])[0])).toEqual([
      '$1,200.20',
      '$100.10',
      '',
    ])
  })
  test('options that no record has can be left out', () => {
    expect(split(crm, [{ field: 'Stage' }], true)).toContainEqual(['Lost', []])
    expect(split(crm, [{ field: 'Stage' }])).not.toContainEqual(['Lost', []])
  })
  test('records of a group keep the order of the view', () => {
    const base = made(crm, {
      edit: 'setValues',
      table: 'People',
      records: ['r_ada', 'r_bob', 'r_cy'].map((one) => ({ id: one, values: { Company: 'Acme' } })),
    })
    const table = tableNamed(base, 'People'),
      rows = query(base, table, { sorts: [{ field: id('Name'), down: true }] })
    expect(tree(branches(base, table, rows, [{ field: id('Company'), down: false }]))).toEqual([
      ['Acme', ['r_cy', 'r_bob', 'r_ada']],
    ])
  })
  test('a grid saved with its one old group still has it, and the first change keeps it', () => {
    const table = tableNamed(crm, 'People'),
      view = viewNamed(crm),
      saved = structuredClone(crm) as { tables: Record<string, { views: Record<string, object> }> }
    const views = saved.tables[table.id]?.views ?? {}
    views[view.id] = { ...view, group: id('Stage') }
    const old = stored(baseShape)(JSON.parse(JSON.stringify(saved)))
    expect(viewNamed(old)).toHaveProperty('group')
    expect(told(old)).toMatchObject({ groups: [{ field: 'Stage', down: false }] })
    const next = made(old, change({ rowHeight: 'tall' }))
    expect(told(next)).toMatchObject({ groups: [{ field: 'Stage', down: false }], rowHeight: 'tall' })
    expect(viewNamed(next)).not.toHaveProperty('group')
    expect(told(made(old, change({ group: null })))).not.toHaveProperty('groups')
    expect(told(made(old, change({ group: 'Company' })))).toMatchObject({ groups: [{ field: 'Company', down: false }] })
  })
  test('a kanban keeps its lanes', () => {
    const base = made(
      crm,
      { edit: 'addView', table: 'People', name: 'Lanes', kind: 'kanban', group: 'Stage' },
      change({ colorBy: { field: 'Stage' } }, 'Lanes'),
    )
    expect(told(base, 'Lanes')).toMatchObject({ group: 'Stage', colorBy: { field: 'Stage' } })
  })
})

test('colors come from a choice, or from the first condition that passes, for a record or one cell', () => {
  const colors = (parts: object, field?: string) => {
    const base = made(crm, change(parts)),
      table = tableNamed(base, 'People'),
      color = colorsIn(base, table, viewNamed(base))
    return ['r_ada', 'r_bob', 'r_cy'].map((one) => {
      const row = table.records[one]
      return row === undefined ? undefined : color(row, field)
    })
  }
  const stage = fieldNamed(crm, 'People', 'Stage'),
    [lead, customer] = stage.kind === 'choice' ? stage.options : []
  expect(colors({ colorBy: { field: 'Stage' } })).toEqual([lead?.color, customer?.color, undefined])
  const conditions = [
    { ...where('Deal', 'more', 1000), color: 'green' },
    { ...where('Deal', 'filled'), color: 'red' },
    { ...where('Active', 'is', true), color: 'blue', field: 'Name' },
  ]
  expect(colors({ colorBy: { conditions } })).toEqual(['red', 'green', undefined])
  expect(colors({ colorBy: { conditions } }, id('Name'))).toEqual([undefined, undefined, 'blue'])
})

describe('summaries', () => {
  const table = tableNamed(crm, 'People'),
    rows = Object.values(table.records)
  test.each<[string, SummaryKind, string]>([
    ['Deal', 'empty', '1'],
    ['Deal', 'filled', '2'],
    ['Deal', 'percentEmpty', '33.3%'],
    ['Deal', 'sum', '$1,300.30'],
    ['Deal', 'average', '$650.15'],
    ['Deal', 'median', '$650.15'],
    ['Deal', 'min', '$100.10'],
    ['Deal', 'max', '$1,200.20'],
    ['Deal', 'range', '$1,100.10'],
    ['Deal', 'deviation', '$777.89'],
    ['Company', 'unique', '1'],
    ['Company', 'percentUnique', '33.3%'],
    ['Tags', 'percentFilled', '33.3%'],
    ['Next call', 'earliest', '2025-12-31'],
    ['Next call', 'latest', '2026-02-01'],
    ['Next call', 'range', '32 days'],
    ['Active', 'checked', '1'],
    ['Active', 'unchecked', '2'],
    ['Active', 'percentChecked', '33.3%'],
  ])('%s: %s is %s', (name, kind, shown) => {
    const field = fieldNamed(crm, 'People', name)
    expect(summariesFor(crm, table, field)).toContain(kind)
    expect(summaryText(crm, table, field, kind, summaryOf(crm, table, rows, field, kind))).toBe(shown)
  })
  test('nothing to take it from shows nothing', () => {
    const deal = fieldNamed(crm, 'People', 'Deal')
    for (const kind of summariesFor(crm, table, deal))
      expect(summaryText(crm, table, deal, kind, summaryOf(crm, table, [], deal, kind))).toMatch(/^(0|\$0\.00)?$/)
  })
})

describe('fields of a view', () => {
  const names = (base: Base) => fieldsIn(tableNamed(base, 'People'), viewNamed(base)).map(({ name }) => name)
  test('a view has its own order, and the table keeps its own', () => {
    const base = made(crm, change({ fieldOrder: ['Active', 'Name', 'Deal'] }))
    expect(names(base)).toEqual(['Name', 'Active', 'Deal', 'Stage', 'Next call', 'Tags', 'Company'])
    expect(names(crm)).toEqual(['Name', 'Stage', 'Deal', 'Next call', 'Tags', 'Company', 'Active'])
    expect(tableNamed(base, 'People').fields).toEqual(tableNamed(crm, 'People').fields)
    const found = describeRecords(base, { table: 'People', view: 'All records' }, 0, 1)
    if (isRefusal(found)) throw new Error(found.message)
    expect(Object.keys(found.records[0]?.values ?? {})).toEqual(['Name', 'Deal', 'Stage', 'Next call', 'Company'])
    expect(names(made(base, { edit: 'addField', table: 'People', field: { name: 'New', kind: 'text' } })).at(-1)).toBe(
      'New',
    )
  })
})

describe('locked views and copies', () => {
  const locked = made(
    crm,
    { edit: 'addView', table: 'People', name: 'Fixed', rowHeight: 'tall', ...where('Deal', 'filled'), locked: true },
    { edit: 'addView', table: 'People', name: 'After' },
  )
  test.each([
    change({ name: 'Mine' }, 'Fixed'),
    change({ rowHeight: 'short' }, 'Fixed'),
    change({ before: null }, 'Fixed'),
    change({ locked: true, hidden: ['Deal'] }, 'Fixed'),
    { edit: 'deleteView', table: 'People', view: 'Fixed' },
  ])('%j is refused while the view is locked', (edit) => {
    expect(attempt(locked, edit)).toMatchObject({ refused: 'not_allowed', message: expect.stringContaining('locked') })
    expect(refusal(attempt(locked, change({ locked: false }, 'Fixed'), edit))).toBe('done')
  })
  test('records of a locked view can still be changed', () => {
    made(locked, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Deal: 3 } }] })
  })
  test('a copy has the settings, stands behind the original, and is open', () => {
    const base = made(
      locked,
      { edit: 'duplicateView', table: 'People', view: 'Fixed' },
      { edit: 'duplicateView', table: 'People', view: 'Fixed' },
    )
    expect(inOrder(tableNamed(base, 'People').views).map(({ name }) => name)).toEqual([
      'All records',
      'Fixed',
      'Fixed copy 2',
      'Fixed copy',
      'After',
    ])
    const { id: _a, order: _b, name: _c, locked: _d, ...settings } = viewNamed(base, 'Fixed')
    expect(viewNamed(base, 'Fixed copy')).toMatchObject(settings)
    expect(viewNamed(base, 'Fixed copy')).not.toHaveProperty('locked')
    const done = attempt(locked, { edit: 'duplicateView', table: 'People', view: 'Fixed', name: 'Mine' })
    if (isRefusal(done)) throw new Error(done.message)
    expect(undoOf(done.base, done)).toMatchObject({ base: locked })
  })
})

test('50,000 records are grouped three deep and added up quickly', () => {
  const stages = ['Lead', 'Customer', 'Lost']
  let base = crm
  for (let round = 0; round < 9; round++)
    base = made(base, {
      edit: 'addRecords',
      table: 'People',
      records: Array.from({ length: 5_000 }, (_, at) => ({
        values: { Name: `Person ${at}`, Deal: at % 97, Stage: stages[at % 3] ?? '', Active: at % 2 === 0 },
      })),
    })
  const table = tableNamed(base, 'People'),
    rows = query(base, table, {}),
    started = worked()
  const all = branches(
    base,
    table,
    rows,
    ['Stage', 'Active', 'Name'].map((name) => ({ field: id(name), down: true })),
  )
  const split = worked() - started
  summaryOf(base, table, rows, fieldNamed(base, 'People', 'Deal'), 'median')
  const added = worked() - started - split
  console.log(`45,000 records: groups ${Math.round(split)} ms, median ${Math.round(added)} ms`)
  expect(all).toHaveLength(4)
  expect(split + added).toBeLessThan(2_000)
})
