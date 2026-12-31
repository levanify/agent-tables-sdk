import { inputJsonSchema } from '@agent-kit/product/effect/schema'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { isList } from './cells.ts'
import { describeBase, describeRecords, summary } from './describe.ts'
import { edits } from './edits/all.ts'
import { filterInput } from './edits/rules.ts'
import { asked, openForm, submission } from './forms.ts'
import { type Base, base as baseShape, type ChartWidget, type Filter, fieldsOf } from './model.ts'
import { query } from './query.ts'
import { isRefusal } from './refusal.ts'
import { stored as readStored } from './schema.ts'
import { summariesFor, summaryOf, summaryText } from './summaries.ts'
import { attempt, crm, fieldNamed, made, tableNamed } from './testing.ts'
import { due } from './workflows.ts'

// A Wednesday.
beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-04-15T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

test('the fields that hold several values are known, also when they take them from another table', () => {
  const base = made(
    crm,
    { edit: 'addField', table: 'People', field: { name: 'Photo', kind: 'files' } },
    { edit: 'addField', table: 'Companies', field: { name: 'Stages', kind: 'lookup', link: 'People', field: 'Stage' } },
  )
  const several = (table: string) =>
    fieldsOf(tableNamed(base, table))
      .filter(isList)
      .map(({ name }) => name)
  expect(several('People')).toEqual(['Tags', 'Company', 'Photo'])
  expect(several('Companies')).toEqual(['People', 'Stages'])
})

const read = (filter: object) => readStored(filterInput)(filter)
const found = (base: Base, table: string, filter: object) => {
  const records = describeRecords(base, { table, filter: read(filter) }, 0, 100)
  if (isRefusal(records)) throw new Error(records.message)
  return records.records.map(({ values }) => values.Name)
}
const rule = (field: string, test: string, value?: unknown, to?: unknown) => ({
  field,
  test,
  ...(value === undefined ? {} : { value }),
  ...(to === undefined ? {} : { to }),
})
const refusal = (result: ReturnType<typeof attempt>): string => (isRefusal(result) ? result.message : 'done')

describe('groups of rules', () => {
  const leadOrRich = { match: 'any', rules: [rule('Stage', 'is', 'Lead'), rule('Deal', 'more', 1_000)] }
  test('each group has its own all or any, three levels deep', () => {
    expect(found(crm, 'People', { groups: [leadOrRich] })).toEqual(['Ada', 'Bob'])
    expect(found(crm, 'People', { rules: [rule('Company', 'filled')], groups: [leadOrRich] })).toEqual(['Ada', 'Bob'])
    expect(found(crm, 'People', { rules: [rule('Tags', 'contains', 'vip')], groups: [leadOrRich] })).toEqual(['Bob'])
    const deep = {
      match: 'any',
      rules: [rule('Name', 'is', 'Cy')],
      groups: [
        {
          match: 'all',
          rules: [rule('Company', 'filled')],
          groups: [leadOrRich, { rules: [rule('Name', 'startsWith', 'a')] }],
        },
      ],
    }
    expect(found(crm, 'People', deep)).toEqual(['Ada', 'Cy'])
  })
  test('a fourth level and too many rules are refused', () => {
    const four = { groups: [{ groups: [{ groups: [{ rules: [] }] }] }] }
    const view = { edit: 'changeView', table: 'People', view: 'All records' }
    expect(refusal(attempt(crm, { ...view, filter: four }))).toContain('groups')
    const many = { rules: Array.from({ length: 50 }, () => rule('Name', 'is', 'x')) }
    expect(refusal(attempt(crm, { ...view, filter: { groups: [many, many, many] } }))).toContain('at most 100 rules')
  })
  test('an empty group says nothing, and is not kept', () => {
    const filter: Filter = { match: 'any', rules: [], groups: [{ match: 'all', rules: [] }] }
    const lead = { field: fieldNamed(crm, 'People', 'Name').id, test: 'is', value: 'Ada' } as const
    const people = tableNamed(crm, 'People')
    expect(query(crm, people, { filter })).toHaveLength(3)
    expect(query(crm, people, { filter: { ...filter, rules: [lead] } }).map(({ id }) => id)).toEqual(['r_ada'])
    const kept = made(crm, {
      edit: 'addView',
      table: 'People',
      name: 'Mine',
      filter: { rules: [rule('Name', 'is', 'Ada')], groups: [{}] },
    })
    expect(JSON.stringify(describeBase(kept))).not.toContain('groups')
  })
  test('what was saved before still opens and means the same', () => {
    const old = { match: 'any', rules: [rule('Stage', 'is', 'Lead'), rule('Next call', 'less', 'today-30')] }
    const base = made(crm, { edit: 'addView', table: 'People', name: 'Old', filter: old })
    const stored = JSON.parse(JSON.stringify(base))
    expect(JSON.stringify(stored.tables.t_people.views)).not.toContain('groups')
    expect(readStored(baseShape)(stored)).toEqual(base)
    expect(describeRecords(base, { table: 'People', view: 'Old' }, 0, 9)).toMatchObject({ count: 2 })
  })
  test('an agent reads a view back the way it can write it', () => {
    const filter = {
      match: 'all',
      rules: [rule('Stage', 'noneOf', ['Lost']), rule('Next call', 'between', 'last month', 'next 7 days')],
      groups: [{ match: 'any', rules: [rule('Tags', 'allOf', ['VIP', 'Press']), rule('Deal', 'between', 1, 200)] }],
    }
    const base = made(crm, { edit: 'addView', table: 'People', name: 'Mine', filter })
    const view = describeBase(base)
      .tables.find(({ name }) => name === 'People')
      ?.views.at(-1)
    expect(view).toMatchObject({ filter })
    expect(readStored(baseShape)(JSON.parse(JSON.stringify(base)))).toEqual(base)
  })
  test('agents are told about groups, periods and the other end', () => {
    const text = JSON.stringify(edits.map(({ input }) => inputJsonSchema(input)))
    for (const part of ['up to three levels', 'past 7 days', 'startsWith', 'the other end'])
      expect(text).toContain(part)
  })
})

describe('tests', () => {
  test.each([
    [rule('Stage', 'noneOf', ['Lead', 'Customer']), ['Cy']],
    [rule('Stage', 'anyOf', 'Lead'), ['Ada']],
    [rule('Tags', 'allOf', ['VIP', 'Press']), ['Bob']],
    [rule('Tags', 'allOf', ['VIP']), ['Bob']],
    [rule('Tags', 'is', ['VIP']), []],
    [rule('Tags', 'noneOf', ['VIP']), ['Ada', 'Cy']],
    [rule('Company', 'allOf', ['Acme']), ['Ada', 'Bob']],
    [rule('Company', 'allOf', ['Acme', 'Bolt']), []],
    [rule('Company', 'anyOf', ['Bolt', 'r_acme']), ['Ada', 'Bob']],
    [rule('Company', 'noneOf', ['Acme']), ['Cy']],
    [rule('Name', 'startsWith', 'b'), ['Bob']],
    [rule('Name', 'endsWith', 'Y'), ['Cy']],
    [rule('Deal', 'between', 100.1, '$1,200.20'), ['Ada', 'Bob']],
    [rule('Deal', 'between', 101, 1_200.2), ['Bob']],
    [rule('Next call', 'between', '2025-12-31', '2026-01-31'), ['Cy']],
    // Not finished yet.
    [rule('Deal', 'between', 5_000), ['Ada', 'Bob', 'Cy']],
  ])('%j finds %j', (one, names) => {
    expect(found(crm, 'People', { rules: [one] })).toEqual(names)
  })
  test('what is not there is refused by name', () => {
    expect(() => found(crm, 'People', { rules: [rule('Stage', 'noneOf', ['Won'])] })).toThrow('"Won" is not an option')
    expect(() => found(crm, 'People', { rules: [rule('Next call', 'is', 'next fortnight')] })).toThrow('needs a date')
    expect(() => found(crm, 'People', { rules: [rule('Deal', 'between', 1, 'lots')] })).toThrow('needs a number')
  })
})

describe('days that move along', () => {
  const days = [
    '2024-12-31',
    '2025-06-01',
    '2025-12-31',
    '2026-01-01',
    '2026-03-31',
    '2026-04-01',
    '2026-04-05',
    '2026-04-06',
    '2026-04-08',
    '2026-04-12',
    '2026-04-13',
    '2026-04-14',
    '2026-04-15',
    '2026-04-16',
    '2026-04-19',
    '2026-04-20',
    '2026-04-22',
    '2026-04-26',
    '2026-04-30',
    '2026-05-01',
    '2026-05-31',
    '2027-01-01',
    '2028-01-01',
  ]
  const base = made(
    crm,
    {
      edit: 'addTable',
      id: 't_days',
      name: 'Days',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Day', kind: 'date' },
        { name: 'Time', kind: 'date', time: true },
      ],
    },
    {
      edit: 'addRecords',
      table: 'Days',
      records: days.map((day) => ({ values: { Name: day, Day: day, Time: `${day}T23:30` } })),
    },
  )
  const span = (one: object) => {
    const names = found(base, 'Days', { rules: [one] })
    expect(names).toEqual(days.slice(days.indexOf(String(names[0])), days.indexOf(String(names.at(-1))) + 1))
    return [names[0], names.at(-1)]
  }
  test.each([
    ['today', '2026-04-15', '2026-04-15'],
    ['yesterday', '2026-04-14', '2026-04-14'],
    ['Tomorrow', '2026-04-16', '2026-04-16'],
    ['today+7', '2026-04-22', '2026-04-22'],
    ['this week', '2026-04-13', '2026-04-19'],
    ['last week', '2026-04-06', '2026-04-12'],
    ['next week', '2026-04-20', '2026-04-26'],
    ['this month', '2026-04-01', '2026-04-30'],
    ['last month', '2026-03-31', '2026-03-31'],
    ['next month', '2026-05-01', '2026-05-31'],
    ['this year', '2026-01-01', '2026-05-31'],
    ['last year', '2025-06-01', '2025-12-31'],
    ['next year', '2027-01-01', '2027-01-01'],
    ['past 7 days', '2026-04-08', '2026-04-15'],
    ['last 7 days', '2026-04-08', '2026-04-15'],
    ['next 7 days', '2026-04-15', '2026-04-22'],
    ['2026-04-20', '2026-04-20', '2026-04-20'],
  ])('is %s runs from %s to %s, with and without a time', (when, first, last) => {
    expect(span(rule('Day', 'is', when))).toEqual([first, last])
    expect(span(rule('Time', 'is', when))).toEqual([first, last])
  })
  test('before, after and between take the ends of a period', () => {
    expect(span(rule('Day', 'less', 'this week'))[1]).toBe('2026-04-12')
    expect(span(rule('Day', 'more', 'this week'))[0]).toBe('2026-04-20')
    expect(span(rule('Day', 'atLeast', 'this month'))[0]).toBe('2026-04-01')
    expect(span(rule('Day', 'atMost', 'this month'))[1]).toBe('2026-04-30')
    expect(span(rule('Day', 'between', 'last month', 'next month'))).toEqual(['2026-03-31', '2026-05-31'])
    expect(found(base, 'Days', { rules: [rule('Day', 'isNot', 'this year')] })).toHaveLength(5)
  })
  test('a week still starts on Monday when today is a Sunday', () => {
    vi.setSystemTime(new Date('2026-04-19T23:00:00Z'))
    expect(span(rule('Day', 'is', 'this week'))).toEqual(['2026-04-13', '2026-04-19'])
  })
})

describe('everything that has a filter', () => {
  const groups = [{ match: 'any', rules: [rule('Stage', 'is', 'Customer'), rule('Deal', 'less', 200)] }]
  test('widgets and summaries', () => {
    expect(summary(crm, { table: 'People', filter: read({ groups }) })).toMatchObject({ records: 2 })
    const base = made(crm, {
      edit: 'addDashboard',
      name: 'All',
      widgets: [{ title: 'Some', kind: 'number', table: 'People', filter: { groups } }],
    })
    const [widget] = (Object.values(base.dashboards)[0]?.widgets ?? []) as ChartWidget[]
    expect(query(base, tableNamed(base, 'People'), { filter: widget?.filter })).toHaveLength(2)
  })
  test('a workflow that matches only groups goes off when a record comes to pass them', () => {
    const workflow = { edit: 'addWorkflow', name: 'Tell', table: 'People', when: 'matches', steps: [] }
    expect(refusal(attempt(crm, { ...workflow, filter: { groups: [{}] } }))).toContain('has to match')
    const base = made(crm, { ...workflow, filter: { groups } })
    const change = (values: object) => {
      const done = attempt(base, { edit: 'setValues', table: 'People', records: [{ id: 'r_cy', values }] })
      if (isRefusal(done)) throw new Error(done.message)
      return due(base, done.base, { puts: done.puts, via: 'web' })
    }
    expect(change({ Deal: 7 })).toMatchObject([{ records: ['r_cy'] }])
    expect(change({ Deal: 700 })).toEqual([])
  })
  test('a form asks a question when the answers pass a filter', () => {
    const when = {
      match: 'any',
      rules: [rule('Stage', 'is', 'Lead')],
      groups: [{ match: 'all', rules: [rule('Active', 'is', true), rule('Deal', 'atLeast', 10)] }],
    }
    const questions = [
      { field: 'Stage' },
      { field: 'Active' },
      { field: 'Deal' },
      { field: 'Name', required: true, when },
    ]
    const base = made(crm, { edit: 'addForm', id: 'm_form', table: 'People', name: 'Ask', open: true, questions })
    const open = openForm(base, 'm_form')
    if (isRefusal(open)) throw new Error(open.message)
    const [stage, active, deal, name] = ['Stage', 'Active', 'Deal', 'Name'].map(
      (one) => fieldNamed(base, 'People', one).id,
    ) as [string, string, string, string]
    const asks = (answers: Record<string, string | number | boolean>) =>
      asked(open, answers).questions.some(({ field }) => field.id === name)
    expect([
      asks({}),
      asks({ [stage]: 'Lead' }),
      asks({ [active]: true }),
      asks({ [active]: true, [deal]: 10 }),
    ]).toEqual([false, true, false, true])
    expect(isRefusal(submission(open, { [stage]: 'Lead' }))).toBe(true)
    expect(describeBase(base).forms[0]?.questions[3]).toMatchObject({ when })
    expect(readStored(baseShape)(JSON.parse(JSON.stringify(base)))).toEqual(base)
    // Only questions before it count, in groups too.
    const early = [{ field: 'Name', when }, { field: 'Stage' }, { field: 'Active' }, { field: 'Deal' }]
    expect(refusal(attempt(base, { edit: 'changeForm', form: 'Ask', questions: early }))).toContain(
      'question before it',
    )
    const less = made(
      base,
      { edit: 'deleteField', table: 'People', field: 'Deal' },
      { edit: 'changeForm', form: 'Ask', name: 'Ask less' },
    )
    expect(JSON.stringify(less.forms)).not.toContain(deal)
    // One rule is still kept and read as one rule.
    const one = made(base, {
      edit: 'changeForm',
      form: 'Ask',
      questions: [{ field: 'Stage' }, { field: 'Name', when: when.rules[0] }],
    })
    expect(describeBase(one).forms[0]?.questions[1]).toMatchObject({ when: when.rules[0] })
  })
})

describe('what is deleted', () => {
  const base = made(crm, {
    edit: 'addView',
    table: 'People',
    name: 'Mine',
    filter: {
      match: 'any',
      rules: [rule('Company', 'anyOf', ['Acme', 'Bolt'])],
      groups: [
        { rules: [rule('Deal', 'more', 1)] },
        { match: 'any', rules: [rule('Deal', 'less', 1), rule('Stage', 'anyOf', ['Lead', 'Lost'])] },
      ],
    },
  })
  const filterOf = (of: Base) =>
    Object.values(tableNamed(of, 'People').views).find(({ name }) => name !== 'All records')?.filter
  const rename = { edit: 'changeView', table: 'People', view: 'Mine', name: 'Ours' }
  test('the rules of a deleted field go with the next change, and so do groups left empty', () => {
    const less = made(base, { edit: 'deleteField', table: 'People', field: 'Deal' })
    expect(query(less, tableNamed(less, 'People'), { filter: filterOf(less) }).length).toBeGreaterThan(0)
    const next = made(less, rename)
    expect(filterOf(next)?.groups).toHaveLength(1)
    expect(filterOf(next)?.groups?.[0]?.rules).toHaveLength(1)
    // The page sends the whole filter back when one rule changes.
    expect(filterOf(made(less, { ...rename, filter: filterOf(less) }))).toEqual(filterOf(next))
  })
  test('a deleted option or record does not stop other changes of the view', () => {
    const less = made(
      base,
      { edit: 'deleteRecords', table: 'Companies', records: ['r_bolt'] },
      { edit: 'changeField', table: 'People', field: 'Stage', options: ['Lead', 'Customer'] },
    )
    expect(filterOf(made(less, rename))).toEqual(filterOf(base))
    expect(filterOf(made(less, { ...rename, filter: filterOf(less) }))).toEqual(filterOf(base))
    // Somebody who writes it anew is told.
    expect(
      refusal(
        attempt(less, {
          edit: 'addView',
          table: 'People',
          name: 'New',
          filter: { rules: [rule('Company', 'anyOf', ['r_bolt'])] },
        }),
      ),
    ).toContain('no record')
  })
})

test('a form can still be changed after a field that a question depends on came to hold files', () => {
  const asks = made(
      crm,
      { edit: 'addField', table: 'People', field: { name: 'Why', kind: 'text' } },
      {
        edit: 'addForm',
        id: 'm_asks',
        table: 'People',
        name: 'Asks',
        questions: [{ field: 'Name' }, { field: 'Why' }, { field: 'Deal', when: { field: 'Why', test: 'filled' } }],
      },
    ),
    changed = made(
      asks,
      { edit: 'changeField', table: 'People', field: 'Why', kind: 'files' },
      { edit: 'changeForm', form: 'Asks', intro: 'Hello' },
    )
  expect(changed.forms.m_asks?.questions).toEqual([
    { field: fieldNamed(changed, 'People', 'Name').id, required: false },
    { field: fieldNamed(changed, 'People', 'Deal').id, required: false },
  ])
})

test('a view whose rules name an option that is gone can still be changed, in groups and in colors', () => {
  const lost = {
      match: 'any',
      groups: [{ rules: [rule('Stage', 'is', 'Lost')] }, { rules: [rule('Deal', 'more', 5)] }],
    },
    view = { table: 'People', view: 'All records' },
    before = made(crm, {
      edit: 'changeView',
      ...view,
      filter: lost,
      colorBy: { conditions: [{ filter: lost, color: 'red' }] },
    }),
    stage = fieldNamed(before, 'People', 'Stage')
  const kept = stage.kind === 'choice' ? stage.options.filter(({ name }) => name !== 'Lost') : []
  const gone = made(before, { edit: 'changeField', table: 'People', field: 'Stage', options: kept }),
    [now] = Object.values(tableNamed(gone, 'People').views)
  const after = made(gone, { edit: 'changeView', ...view, locked: true, colorBy: now?.colorBy }),
    [locked] = Object.values(tableNamed(after, 'People').views)
  expect(locked?.locked).toBe(true)
  expect(locked?.filter).toEqual(now?.filter)
  expect(locked?.colorBy).toEqual(now?.colorBy)
})

test('groups of rules hold in the conditions of a form and in the filter of a dashboard', () => {
  const groups = [{ match: 'any', rules: [rule('Stage', 'is', 'Customer'), rule('Active', 'is', true)] }],
    base = made(
      crm,
      {
        edit: 'addForm',
        id: 'm_deep',
        table: 'People',
        name: 'Deep',
        questions: [{ field: 'Stage' }, { field: 'Active' }, { field: 'Deal', when: { groups } }],
      },
      {
        edit: 'addDashboard',
        id: 'd_deep',
        name: 'Deep',
        widgets: [{ title: 'All', kind: 'number', table: 'People' }],
        filters: [{ table: 'People', filter: { groups } }],
      },
      { edit: 'changeForm', form: 'Deep', intro: 'Hello' },
      { edit: 'changeDashboard', dashboard: 'Deep', name: 'Deeper' },
    )
  expect(base.forms.m_deep?.questions[2]).toMatchObject({ when: { groups: [{ match: 'any' }] } })
  expect(base.dashboards.d_deep?.filters).toMatchObject([{ filter: { groups: [{ match: 'any' }] } }])
  const early = [{ field: 'Deal', when: { groups } }, { field: 'Stage' }, { field: 'Active' }]
  expect(refusal(attempt(base, { edit: 'changeForm', form: 'Deep', questions: early }))).toContain('before it')
})

test('steps of a workflow take groups of rules, and never reach more records when a field is deleted', () => {
  const groups = [{ match: 'any', rules: [rule('Stage', 'is', 'Lost'), rule('Active', 'is', true)] }],
    clean = {
      edit: 'addWorkflow',
      id: 'w_clean',
      name: 'Clean',
      table: 'People',
      when: 'pressed',
      steps: [
        { id: 's_old', kind: 'find', table: 'People', filter: { groups } },
        { kind: 'delete', of: 's_old' },
        { kind: 'if', filter: { groups }, yes: [], no: [] },
      ],
    }
  const base = made(crm, clean),
    stepsOf = (from: Base) => from.workflows.w_clean?.steps
  expect(stepsOf(base)).toMatchObject([{ filter: { groups: [{}] } }, {}, { filter: { groups: [{}] } }])
  const save = (from: Base) => ({ edit: 'changeWorkflow', workflow: 'Clean', name: 'Cleaner', steps: stepsOf(from) })
  // An option that is gone matches nobody, so it can stay.
  const stage = fieldNamed(base, 'People', 'Stage'),
    options = stage.kind === 'choice' ? stage.options.filter(({ name }) => name !== 'Lost') : []
  const less = made(base, { edit: 'changeField', table: 'People', field: 'Stage', options })
  expect(stepsOf(made(less, save(less)))).toEqual(stepsOf(base))
  // Without its rule about a gone field, the step would find, and then delete, other records.
  const gone = made(base, { edit: 'deleteField', table: 'People', field: 'Active' })
  expect(refusal(attempt(gone, save(gone)))).toContain('no field')
})

test('people, lengths of time and lookups work in groups, summaries and workflows', () => {
  const people = { u_ann: { id: 'u_ann', name: 'Ann' }, u_bo: { id: 'u_bo', name: 'Bo' } },
    base = made(
      { ...crm, people },
      { edit: 'addField', table: 'People', field: { name: 'Owner', kind: 'person' } },
      { edit: 'addField', table: 'People', field: { name: 'Spent', kind: 'duration' } },
      { edit: 'addField', table: 'People', field: { name: 'Their stage', kind: 'text' } },
      {
        edit: 'setValues',
        table: 'People',
        records: [
          { id: 'r_ada', values: { Owner: ['Ann'], Spent: '1:30' } },
          { id: 'r_bob', values: { Owner: ['Bo'], Spent: '0:45' } },
        ],
      },
    )
  const by = (value: string) => ({ groups: [{ match: 'any', rules: [rule('Owner', 'anyOf', [value])] }] })
  expect(found(base, 'People', by('Ann'))).toEqual(['Ada'])
  expect(found(base, 'People', { rules: [rule('Owner', 'noneOf', ['Ann'])] })).toEqual(['Bob', 'Cy'])
  expect(found(base, 'People', { rules: [rule('Spent', 'between', '0:30', '1:00')] })).toEqual(['Bob'])
  const table = tableNamed(base, 'People'),
    spent = fieldNamed(base, 'People', 'Spent'),
    rows = query(base, table, {})
  expect(summariesFor(base, table, spent)).toContain('sum')
  expect(summaryText(base, table, spent, 'sum', summaryOf(base, table, rows, spent, 'sum'))).toBe('2:15')
  expect(summariesFor(base, table, fieldNamed(base, 'People', 'Owner'))).not.toContain('sum')
  // Somebody who left stays in the rules of a view, and nothing else about the view gets stuck.
  const mine = made(base, { edit: 'changeView', table: 'People', view: 'All records', filter: by('Ann') }),
    left = { ...mine, people: { u_bo: people.u_bo } }
  const [view] = Object.values(tableNamed(mine, 'People').views)
  const after = made(left, {
    edit: 'changeView',
    table: 'People',
    view: 'All records',
    filter: view?.filter,
    frozen: 2,
  })
  expect(Object.values(tableNamed(after, 'People').views)[0]).toMatchObject({ frozen: 2, filter: view?.filter })
})
