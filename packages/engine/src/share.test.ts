import { Result } from 'effect'
import { describe, expect, test } from 'vitest'
import { baseFromFile, fileOfBase } from './base-file.ts'
import { baselineIn } from './baselines.ts'
import { cell, textOf } from './cells.ts'
import { type RawEdit, request, takenBack, undoOf } from './change.ts'
import { chartOf, dotsOf, figureOf, lineOf, type Mark } from './charts.ts'
import { describeBase } from './describe.ts'
import { partsOfChart } from './edits/chart-parts.ts'
import { chartWith } from './flat-chart.ts'
import { flatView } from './flat-view.ts'
import {
  type Base,
  base as baseShape,
  emptyBase,
  fieldsOf,
  inOrder,
  recordsOf,
  type Table,
  type View,
  type ViewChart,
} from './model.ts'
import { lostInChart } from './pages.ts'
import { planOf } from './plan.ts'
import { query } from './query.ts'
import { isRefusal, type Refusal } from './refusal.ts'
import { loosely, stored } from './schema.ts'
import { broughtIn, type Incoming, incomingCsv, tableFrom } from './syncing.ts'
import { attempt, crm, fieldNamed, made, tableNamed } from './testing.ts'
import { broughtBack } from './trash.ts'
import { colorsIn } from './views.ts'
import { due } from './workflows.ts'

const ok = <Value>(value: Value | Refusal): Value => {
  if (isRefusal(value)) throw new Error(value.message)
  return value
}
const messageOf = (value: unknown): string => (isRefusal(value) ? value.message : 'It was done')
const viewOf = (base: Base, table: string, view: string): View => {
  const found = inOrder(tableNamed(base, table).views).find(({ name }) => name === view)
  if (found === undefined) throw new Error(`No view ${view}`)
  return found
}
/** The one table of what a visitor gets, by the names of its fields. */
function shared(base: Base, table: string, view: string) {
  const flat = flatView(base, tableNamed(base, table), viewOf(base, table, view)),
    [only] = Object.values(flat.tables)
  if (only === undefined) throw new Error('No table')
  const rows = recordsOf(only).map((row) =>
    Object.fromEntries(
      fieldsOf(only).flatMap((field) => {
        const text = textOf(flat, field, cell(flat, only, row, field), only)
        return text === '' ? [] : [[field.name, text]]
      }),
    ),
  )
  return { flat, table: only, view: Object.values(only.views)[0] as View, rows, text: JSON.stringify(flat) }
}
const kindsOf = (table: Table) => Object.fromEntries(fieldsOf(table).map(({ name, kind }) => [name, kind]))

const people: Base = {
  ...made(
    crm,
    { edit: 'addField', table: 'People', field: { name: 'Owner', kind: 'person' } },
    { edit: 'addField', table: 'People', field: { name: 'Double', kind: 'formula', formula: '{Deal} * 2' } },
    { edit: 'addField', table: 'People', field: { name: 'Soon', kind: 'formula', formula: '{Next call}' } },
    { edit: 'addField', table: 'People', field: { name: 'Secret', kind: 'text', description: 'Never tell' } },
    { edit: 'addField', table: 'People', field: { name: 'No', kind: 'counter', prefix: 'P-', digits: 3 } },
    { edit: 'addField', table: 'People', field: { name: 'Made', kind: 'madeAt' } },
    {
      edit: 'addField',
      table: 'Companies',
      field: { name: 'Largest', kind: 'rollup', link: 'People', field: 'Deal', how: 'max' },
    },
    { edit: 'addField', table: 'Companies', field: { name: 'Stages', kind: 'lookup', link: 'People', field: 'Stage' } },
    { edit: 'addField', table: 'Companies', field: { name: 'Deals', kind: 'lookup', link: 'People', field: 'Deal' } },
    {
      edit: 'setValues',
      table: 'People',
      records: [
        { id: 'r_ada', values: { Secret: 'hush one' } },
        { id: 'r_bob', values: { Secret: 'hush two' } },
      ],
    },
    { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Between us' },
  ),
  people: { u_ann: { id: 'u_ann', name: 'Ann' }, u_ben: { id: 'u_ben', name: 'Ben' } },
}
const withOwner = made(people, {
  edit: 'setValues',
  table: 'People',
  records: [{ id: 'r_ada', values: { Owner: ['u_ben'] } }],
})
const view = (kind: View['kind'], rest: object = {}): RawEdit => ({
  edit: 'addView',
  table: 'People',
  name: 'Shared',
  kind,
  ...rest,
})

describe('what a visitor gets of a view', () => {
  test('is the records and fields it shows, in its order, and nothing about the rest', () => {
    const base = made(
      withOwner,
      view('grid', {
        filter: { rules: [{ field: 'Secret', test: 'contains', value: 'hush' }] },
        sorts: [{ field: 'Deal', down: true }],
        hidden: ['Secret', 'Stage', 'Tags', 'Active'],
      }),
    )
    const { table, rows, text, view: shown, flat } = shared(base, 'People', 'Shared')
    expect(rows).toEqual(
      [
        { Name: 'Bob', Deal: '$1,200.20', Company: 'Acme', Double: '2,400.4', No: 'P-002', Made: '2026-01-05 10:00' },
        {
          Name: 'Ada',
          Deal: '$100.10',
          'Next call': '2026-02-01',
          Company: 'Acme',
          Owner: 'Ben',
          Double: '200.2',
          Soon: '2026-02-01',
          No: 'P-001',
          Made: '2026-01-05 10:00',
        },
      ].map((row) => ('Double' in row ? { ...row, Double: row.Double.replace(',', '') } : row)),
    )
    expect(kindsOf(table)).toEqual({
      Name: 'text',
      Deal: 'number',
      'Next call': 'date',
      Company: 'text',
      Owner: 'text',
      Double: 'number',
      Soon: 'date',
      No: 'text',
      Made: 'date',
    })
    for (const hidden of [
      'Secret',
      'hush',
      'Never tell',
      'Between us',
      'Stage',
      'Lead',
      'VIP',
      'Cy',
      'Bolt',
      'Companies',
    ])
      expect(text).not.toContain(hidden)
    for (const id of ['u_ann', 'u_ben', 'r_acme', 'r_cy', 't_companies']) expect(text).not.toContain(id)
    expect(shown).toMatchObject({ sorts: [], hidden: [] })
    expect(shown.filter).toBeUndefined()
    expect(Object.keys(flat.tables)).toHaveLength(1)
    // It is a base like any other, so the same page shows it.
    expect(stored(baseShape)(JSON.parse(text))).toEqual(JSON.parse(text))
  })
  test('keeps what a rollup and a lookup show', () => {
    const base = made(people, { edit: 'addView', table: 'Companies', name: 'Shared', kind: 'grid' }),
      { table, rows, text } = shared(base, 'Companies', 'Shared')
    expect(rows[0]).toMatchObject({
      Name: 'Acme',
      Largest: '$1,200.20',
      Stages: 'Lead, Customer',
      Deals: '$100.10, $1,200.20',
    })
    expect(kindsOf(table)).toMatchObject({ Largest: 'number', Stages: 'choices', Deals: 'text' })
    expect(text).not.toContain('Lost')
  })
  test('keeps lanes of a kanban, also those by people, without who they are', () => {
    const base = made(
        withOwner,
        view('kanban', { group: 'Owner', total: 'Deal', hidden: ['Owner', 'Deal', 'Secret'] }),
      ),
      { table, view: shown, rows, text } = shared(base, 'People', 'Shared')
    const lane = table.fields[shown.group ?? '']
    expect(lane).toMatchObject({ kind: 'choices', options: [{ name: 'Ben' }] })
    expect(shown.hidden).toEqual([fieldNamed(base, 'People', 'Deal').id, lane?.id])
    expect(rows[0]).toMatchObject({ Name: 'Ada', Owner: 'Ben' })
    expect(text).not.toContain('u_ben')
    // Lanes without cards show too, so their names do.
    const stages = shared(made(people, view('kanban', { group: 'Stage' })), 'People', 'Shared')
    expect(stages.text).toContain('Lost')
  })
  test('keeps colors without saying what they mean', () => {
    const base = made(
      people,
      view('gallery', {
        hidden: ['Secret', 'Active'],
        colorBy: {
          conditions: [
            { filter: { rules: [{ field: 'Secret', test: 'is', value: 'hush one' }] }, color: 'red' },
            { filter: { rules: [{ field: 'Active', test: 'is', value: true }] }, color: 'blue', field: 'Name' },
            { filter: { rules: [{ field: 'Active', test: 'is', value: true }] }, color: 'pink', field: 'Secret' },
          ],
        },
      }),
    )
    const { flat, table, view: shown, text } = shared(base, 'People', 'Shared'),
      colorOf = colorsIn(flat, table, shown),
      name = fieldsOf(table)[0]?.id
    expect(recordsOf(table).map((row) => [colorOf(row), colorOf(row, name)])).toEqual([
      ['red', undefined],
      [undefined, undefined],
      [undefined, 'blue'],
    ])
    expect(text).not.toMatch(/hush|Secret|Active|pink/)
  })
  test('keeps what waits for what and how much is done in a gantt, and parents in a list', () => {
    const base = made(
      people,
      { edit: 'addField', table: 'People', field: { name: 'Waits for', kind: 'link', table: 'People' } },
      { edit: 'addField', table: 'People', field: { name: 'Half', kind: 'formula', formula: '0.5' } },
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { 'Waits for': ['r_cy', 'r_bob'] } }] },
      view('gantt', {
        start: 'Next call',
        after: 'Waits for',
        progress: 'Half',
        hidden: ['Waits for', 'Waits for (back)', 'Half', 'Next call', 'Secret'],
        filter: { rules: [{ field: 'Next call', test: 'filled' }] },
      }),
    )
    const { flat, table, view: shown, text } = shared(base, 'People', 'Shared'),
      plan = planOf(flat, table, shown, query(flat, table, shown))
    expect(plan.ties).toMatchObject([{ from: 'r_cy', to: 'r_ada' }])
    expect(plan.tasks.map(({ done }) => done)).toEqual([0.5, 0.5])
    expect(text).not.toMatch(/r_bob|Bob|Waits for|Half/)
    const tree = shared(made(base, { ...view('list', { parent: 'Waits for' }), name: 'Tree' }), 'People', 'Tree')
    expect(tree.table.fields[tree.view.parent ?? '']).toMatchObject({ kind: 'link', table: 't_people' })
  })
  test('has places, signatures and what was found by equal values, and no prompt of AI', () => {
    const base = made(
      people,
      { edit: 'addField', table: 'People', field: { name: 'Office', kind: 'location' } },
      { edit: 'addField', table: 'People', field: { name: 'Signed', kind: 'signature' } },
      {
        edit: 'addField',
        table: 'People',
        field: { name: 'Mood', kind: 'text', ai: { prompt: 'Is {Secret} rude?', when: 'hand' } },
      },
      {
        edit: 'addTable',
        name: 'Bonuses',
        fields: [
          { name: 'Who', kind: 'text' },
          { name: 'Sum', kind: 'number' },
        ],
      },
      { edit: 'addRecords', table: 'Bonuses', records: [{ values: { Who: 'Ada', Sum: 30 } }] },
      {
        edit: 'setValues',
        table: 'People',
        records: [
          {
            id: 'r_ada',
            values: { Office: 'Quiet Lane 5 (1.3521, 103.8198)', Signed: { typed: 'Ada L' }, Mood: 'Polite' },
          },
        ],
      },
      ...(['Bonus', 'All bonuses'] as const).map((name, at) => ({
        edit: 'addField' as const,
        table: 'People',
        field: {
          name,
          kind: 'match' as const,
          table: 'Bonuses',
          pairs: [{ here: 'Name', there: 'Who' }],
          field: 'Sum',
          ...(at === 0 ? {} : { how: 'sum' as const }),
        },
      })),
      { edit: 'addView', table: 'People', name: 'Open', kind: 'grid', hidden: ['Secret'] },
      { edit: 'addView', table: 'People', name: 'World', kind: 'map', place: 'Office', hidden: ['Secret', 'Office'] },
    )
    const open = shared(base, 'People', 'Open'),
      ada = open.rows.find(({ Name }) => Name === 'Ada')
    expect(ada).toMatchObject({
      Office: 'Quiet Lane 5 (1.3521, 103.8198)',
      Signed: 'Signed',
      Mood: 'Polite',
      Bonus: '30',
      'All bonuses': '30',
    })
    expect(kindsOf(open.table)).toMatchObject({ Office: 'location', Signed: 'signature', Bonus: 'number' })
    expect(open.text).toMatch(/typed:Ada L/)
    expect(open.text).not.toMatch(/rude|prompt|Bonuses|hush/)
    // A map whose place is hidden has its pins, and not the addresses.
    const world = shared(base, 'People', 'World')
    expect(world.view.place).toBe(fieldNamed(base, 'People', 'Office').id)
    expect(world.text).toMatch(/1\.3521, 103\.8198/)
    expect(world.text).not.toMatch(/Quiet Lane/)
    expect(Result.isSuccess(loosely(baseShape)(world.flat))).toBe(true)
  })
  test('has the days of the saved plan that a gantt compares with, and not what it is called', () => {
    const base = made(
      people,
      {
        edit: 'addView',
        table: 'People',
        name: 'Plan',
        kind: 'gantt',
        start: 'Next call',
        filter: { rules: [{ field: 'Name', test: 'is', value: 'Ada' }] },
      },
      {
        edit: 'setValues',
        table: 'People',
        records: ['r_ada', 'r_bob'].map((id) => ({ id, values: { 'Next call': '2026-03-02' } })),
      },
      { edit: 'addBaseline', table: 'People', view: 'Plan', name: 'Before the crisis' },
      { edit: 'addBaseline', table: 'People', view: 'Plan', name: 'Another crisis' },
      { edit: 'changeView', table: 'People', view: 'Plan', baseline: 'Before the crisis', critical: true },
    )
    const { flat, table, view, text } = shared(base, 'People', 'Plan'),
      plan = baselineIn(table, view)
    expect(plan?.days).toEqual({ r_ada: ['2026-03-02', '2026-03-02'] })
    expect(view.critical).toBe(true)
    expect(Object.keys(table.baselines ?? {})).toHaveLength(1)
    expect(text).not.toMatch(/crisis|r_bob/)
    expect(Result.isSuccess(loosely(baseShape)(flat))).toBe(true)
  })
  test('has no hidden field that this kind of view does not draw with', () => {
    const base = made(people, view('grid', { hidden: ['Next call', 'Soon'] })),
      grid = { ...viewOf(base, 'People', 'Shared'), start: fieldNamed(base, 'People', 'Next call').id }
    expect(JSON.stringify(flatView(base, tableNamed(base, 'People'), grid))).not.toContain('Next call')
  })
})

const when = { now: '2026-02-01T09:00:00.000Z', by: 'Sync' },
  from = { kind: 'csv', name: 'files.example.com' } as const
const csv = (text: string, was?: Table): Incoming => ok(incomingCsv(text, 'Code', was))
const start = ok(
  tableFrom(
    crm,
    { id: 't_stock', view: 'v_stock', name: 'Stock' },
    csv('Code,Item,Count\nA1,Apple,3\nB2,Bread,5\nC3,Cake,1\n'),
    from,
    when,
  ),
)
const stock = made(
  start.base,
  { edit: 'addField', table: 'Stock', field: { name: 'Note', kind: 'text' } },
  {
    edit: 'setValues',
    table: 'Stock',
    records: recordsOf(tableNamed(start.base, 'Stock')).map(({ id }, at) => ({
      id,
      values: { Note: `Note ${at + 1}` },
    })),
  },
)
const sync = (base: Base, text: string, source: Parameters<typeof broughtIn>[3] = from) =>
  broughtIn(base, 't_stock', csv(text, tableNamed(base, 'Stock')), source, when)
const shownIn = (base: Base) => {
  const table = tableNamed(base, 'Stock')
  return recordsOf(table).map((row) =>
    fieldsOf(table)
      .map((field) => textOf(base, field, cell(base, table, row, field), table))
      .join('|'),
  )
}

/** What a chart draws, in words. */
function drawn(base: Base, table: Table, view: View) {
  const { chart } = view
  if (chart === undefined) throw new Error('No chart')
  const rows = query(base, table, view),
    { points, series, total } = chartOf(base, table, chart, rows),
    says = ({ name, text, value }: Mark) => `${name}: ${text} (${value})`,
    { dots, series: groups } = dotsOf(base, table, chart, rows)
  return {
    points: points.map((point) => [says(point), ...point.parts.map(says)]),
    total: total === undefined ? undefined : says(total),
    series: [...series, ...groups].map(({ name, slot }) => `${slot} ${name}`),
    line: chart.line === undefined ? [] : lineOf(base, table, chart.line, points).map(says),
    dots: dots.map(({ x, y, texts, slot }) => [x, y, ...texts, slot]),
    figure: { ...figureOf(base, table, chart, rows, '2026-02-10'), rows: undefined },
  }
}
describe('what a visitor gets of a chart', () => {
  const count = { how: 'count' }
  const deal = (how: string) => ({ how, field: 'Deal' })
  const charts: readonly (readonly [says: string, chart: object, brings: readonly string[]])[] = [
    ['a number', { kind: 'number', measure: count }, []],
    [
      'a number with a target and the month before',
      { kind: 'number', measure: deal('sum'), target: 900, compare: { field: 'Next call', every: 'month' } },
      ['Deal', 'Next call'],
    ],
    ['the latest day', { kind: 'number', measure: { how: 'max', field: 'Next call' } }, ['Next call']],
    ['bars by options', { kind: 'bars', by: 'Stage', split: 'Tags', measure: deal('sum') }, ['Deal', 'Stage', 'Tags']],
    ['columns by people', { kind: 'columns', by: 'Owner', measure: deal('average') }, ['Deal', 'Owner']],
    ['bars by links', { kind: 'bars', by: 'Company', split: 'Active', measure: count }, ['Active', 'Company']],
    [
      'bars by a formula',
      { kind: 'bars', by: 'Double', measure: { how: 'sum', field: 'Double' } },
      ['Double', 'Double'],
    ],
    [
      'an average of a formula',
      { kind: 'bars', by: 'Stage', measure: { how: 'average', field: 'Double' } },
      ['Double', 'Stage'],
    ],
    ['a pie by names', { kind: 'pie', by: 'Name', measure: count }, ['Name']],
    [
      'a line of months',
      { kind: 'line', by: 'Next call', every: 'month', measure: deal('sum') },
      ['Deal', 'Next call'],
    ],
    ['an area by when they were made', { kind: 'area', by: 'Made', every: 'week', measure: count }, ['Made']],
    ['a scatter', { kind: 'scatter', x: 'Next call', y: 'Deal', split: 'Owner' }, ['Deal', 'Next call', 'Owner']],
    ['a scatter of formulas', { kind: 'scatter', x: 'Deal', y: 'Double' }, ['Deal', 'Double']],
    ['a pivot', { kind: 'pivot', by: 'Company', split: 'Stage', measure: deal('max') }, ['Company', 'Deal', 'Stage']],
    ['a sankey', { kind: 'sankey', by: 'Stage', split: 'Company', measure: count }, ['Company', 'Stage']],
    ['a gauge', { kind: 'gauge', measure: deal('sum'), target: 5000 }, ['Deal']],
    ['a heatmap', { kind: 'heatmap', by: 'Stage', split: 'Owner', measure: count }, ['Owner', 'Stage']],
    [
      'columns with a line',
      { kind: 'combined', by: 'Company', measure: count, line: deal('average') },
      ['Company', 'Deal'],
    ],
  ]
  test.each(charts)('%s draws the same, from the fields it uses and no others', (_says, chart, brings) => {
    // All of them are hidden, but the one that comes first.
    const hidden = fieldsOf(tableNamed(withOwner, 'People')).flatMap(({ name }) => (name === 'Name' ? [] : [name])),
      base = made(withOwner, view('chart', { chart, hidden, colorBy: { field: 'Stage' } })),
      { flat, table, view: shown, text } = shared(base, 'People', 'Shared')
    expect(drawn(flat, table, shown)).toEqual(drawn(base, tableNamed(base, 'People'), viewOf(base, 'People', 'Shared')))
    expect(
      fieldsOf(table)
        .map(({ name }) => name)
        .sort(),
    ).toEqual(brings)
    if (!brings.includes('Name')) expect(text).not.toMatch(/Ada|Bob|"Cy"/)
    expect(text).not.toMatch(/Secret|hush|Between us|u_ann|u_ben|r_acme|t_companies/)
    expect(stored(baseShape)(JSON.parse(text))).toEqual(JSON.parse(text))
  })
  test('has a use for every field that a chart can be set up with', () => {
    // The parts come from the list of the engine, so a new kind of chart or a new part shows up here.
    const table = tableNamed(withOwner, 'People'),
      ids = fieldsOf(table).map(({ id }) => id),
      some = (at: number) => ids[at] ?? ''
    for (const kind of Object.keys(partsOfChart) as (keyof typeof partsOfChart)[]) {
      const all: Record<string, unknown> = {
        by: some(1),
        split: some(4),
        x: some(3),
        y: some(2),
        line: { how: 'sum', field: some(2) },
        compare: { field: some(3), every: 'month' },
      }
      const used = Object.fromEntries(partsOfChart[kind].flatMap((part) => (part in all ? [[part, all[part]]] : []))),
        asked: string[] = []
      chartWith(table, { ...all, kind, measure: { how: 'count' } } as ViewChart, ({ id }) => {
        asked.push(id)
        return id
      })
      expect(asked.sort(), kind).toEqual((JSON.stringify(used).match(/f_\w+/g) ?? []).sort())
    }
  })
  test('places records by their counted number, without its letters', () => {
    const base = made(withOwner, view('chart', { chart: { kind: 'scatter', x: 'No', y: 'Deal' } })),
      { flat, table, view: shown } = shared(base, 'People', 'Shared')
    expect(drawn(flat, table, shown).dots).toEqual([
      [1, 100.1, '1', '$100.10', 1],
      [2, 1200.2, '2', '$1,200.20', 1],
    ])
  })
  test('has no text where only numbers count, and no files', () => {
    const files = made(
      withOwner,
      { edit: 'addField', table: 'People', field: { name: 'Scan', kind: 'files' } },
      view('chart', { chart: { kind: 'bars', by: 'Stage', measure: { how: 'sum', field: 'Secret' } } }),
      {
        ...view('chart', { chart: { kind: 'number', measure: { how: 'max', field: 'Owner' } } }),
        name: 'People in it',
      },
    )
    expect(shared(files, 'People', 'Shared').text).not.toMatch(/hush/)
    expect(shared(files, 'People', 'People in it').text).not.toMatch(/Ben|u_ben/)
  })
  test('does not have dashboards, pages, what the app is called or the records that its filter leaves out', () => {
    const base = made(
      withOwner,
      {
        edit: 'addDashboard',
        name: 'Board of the boss',
        widgets: [{ title: 'Quiet total', kind: 'number', table: 'People', measure: deal('sum') }],
      },
      { edit: 'setApp', name: 'Sales desk', color: 'teal', opens: true },
      view('chart', {
        chart: { kind: 'pie', by: 'Name', measure: count },
        filter: { rules: [{ field: 'Secret', test: 'contains', value: 'one' }] },
      }),
    )
    const { flat, text } = shared(base, 'People', 'Shared')
    expect(text).toMatch(/Ada/)
    expect(text).not.toMatch(/Bob|Board of the boss|Quiet total|Sales desk|teal|hush|filter/)
    expect(Object.keys(flat).sort()).toEqual([...Object.keys(emptyBase), ...(base.zone ? ['zone'] : [])].sort())
    expect(flat).toMatchObject({ ...emptyBase, tables: flat.tables })
  })
  test('says what is missing after a field of it was deleted', () => {
    const chart = { kind: 'bars', by: 'Stage', measure: count },
      base = made(withOwner, view('chart', { chart }), { edit: 'deleteField', table: 'People', field: 'Stage' }),
      { table, view: shown } = shared(base, 'People', 'Shared')
    expect(fieldsOf(table)).toEqual([])
    expect(shown.chart === undefined ? '' : lostInChart(table, shown.chart)).toBeTruthy()
  })
})

describe('a table that is filled from elsewhere', () => {
  test('follows its source and keeps what was written beside it', () => {
    const next = ok(sync(stock, 'Code,Item,Count\nC3,Cake,1\nA1,Green apple,3\nD4,Dates,9\n'))
    expect(shownIn(next.base)).toEqual(['C3|Cake|1|Note 3', 'A1|Green apple|3|Note 1', 'D4|Dates|9|'])
    // One moved, one changed, one came and one went. The rest is left alone.
    expect(next.puts.length).toBeLessThanOrEqual(5)
    expect(messageOf(sync(next.base, 'Code,Item,Count\nC3,Cake,1\nA1,Green apple,3\nD4,Dates,9\n'))).toMatch(/Nothing/)
  })
  test('keeps records that are gone if that was asked for', () => {
    const next = ok(sync(stock, 'Code,Item,Count\nA1,Apple,3\n', { ...from, keeps: true }))
    expect(shownIn(next.base)).toEqual(['A1|Apple|3|Note 1', 'B2|Bread|5|Note 2', 'C3|Cake|1|Note 3'])
  })
  test('takes over new columns, columns that go, and values that no longer fit', () => {
    const next = ok(sync(stock, 'Code,Count,Shelf,Note\nA1,many,7,x\nB2,5,8,y\n')).base
    expect(shownIn(next)).toEqual(['A1|many|Note 1|7|x', 'B2|5|Note 2|8|y'])
    expect(fieldsOf(tableNamed(next, 'Stock')).map(({ name, kind }) => `${name}: ${kind}`)).toEqual([
      'Code: text',
      'Count: text',
      'Note: text',
      'Shelf: number',
      'Note 2: text',
    ])
  })
  test('matches repeated values one by one, and says when the column is gone', () => {
    const twice = ok(sync(stock, 'Code,Item\nA1,Apple\nA1,Avocado\n')).base
    expect(shownIn(twice)).toEqual(['A1|Apple|Note 1', 'A1|Avocado|'])
    expect(messageOf(incomingCsv('Item\nApple\n', 'Code'))).toBe(
      'There is no column "Code" in this file. There are Item',
    )
  })
  test('refuses edits of what comes from there, and says why', () => {
    const [first] = recordsOf(tableNamed(stock, 'Stock')),
      id = first?.id ?? ''
    const refused: readonly RawEdit[] = [
      { edit: 'setValues', table: 'Stock', records: [{ id, values: { Item: 'Pear' } }] },
      { edit: 'addRecords', table: 'Stock', records: [{ values: { Note: 'New' } }] },
      { edit: 'deleteRecords', table: 'Stock', records: [id] },
      { edit: 'moveRecords', table: 'Stock', records: [id], before: null },
      { edit: 'duplicateRecords', table: 'Stock', records: [{ id }] },
      { edit: 'changeField', table: 'Stock', field: 'Item', name: 'Thing' },
      { edit: 'changeField', table: 'Stock', field: 'Count', kind: 'text' },
      { edit: 'deleteField', table: 'Stock', field: 'Item' },
      { edit: 'addForm', table: 'Stock', name: 'Stock form' },
    ]
    for (const edit of refused)
      expect(messageOf(attempt(stock, edit)), edit.edit).toMatch(/^Stock is filled from files/)
  })
  test('takes edits of everything else', () => {
    const [first] = recordsOf(tableNamed(stock, 'Stock'))
    const next = made(
      stock,
      { edit: 'setValues', table: 'Stock', records: [{ id: first?.id, values: { Note: 'Mine' } }] },
      { edit: 'changeField', table: 'Stock', field: 'Item', before: null },
      { edit: 'changeField', table: 'Stock', field: 'Note', name: 'Remark' },
      { edit: 'addField', table: 'Stock', field: { name: 'Supplier', kind: 'link', table: 'Companies' } },
      { edit: 'addView', table: 'Stock', name: 'Cards', kind: 'gallery' },
      { edit: 'changeTable', table: 'Stock', name: 'Goods' },
    )
    expect(fieldsOf(tableNamed(next, 'Goods')).map(({ name }) => name)).toEqual([
      'Code',
      'Count',
      'Remark',
      'Item',
      'Supplier',
    ])
    expect(tableNamed(made(next, { edit: 'deleteTable', table: 'Companies' }), 'Goods').source).toEqual(from)
  })
  test('is a table like any other after its sync is stopped, and in a copy', () => {
    const id = recordsOf(tableNamed(stock, 'Stock'))[0]?.id
    const change = (table: string) => ({ edit: 'setValues', table, records: [{ id, values: { Item: 'Pear' } }] })
    const free = made(stock, { edit: 'stopSync', table: 'Stock' }, change('Stock'))
    expect(shownIn(free)[0]).toBe('A1|Pear|3|Note 1')
    expect(messageOf(broughtIn(free, 't_stock', csv('Code\nA1\n'), from, when))).toMatch(/no longer/)
    const copy = made(stock, { edit: 'duplicateTable', table: 'Stock', name: 'Copy' }),
      field = made(stock, { edit: 'duplicateField', table: 'Stock', field: 'Item', name: 'My item' })
    expect(JSON.stringify(tableNamed(copy, 'Copy'))).not.toMatch(/synced|source/)
    expect(fieldNamed(field, 'Stock', 'My item').synced).toBeUndefined()
    const file = ok(baseFromFile(JSON.parse(JSON.stringify(fileOfBase('Shop', stock))), 'u_ann'))
    expect(JSON.stringify(file.base)).not.toMatch(/"synced"|files\.example/)
  })
  test('cannot be broken by undo, and going back to a version still works', () => {
    const next = ok(sync(stock, 'Code,Item,Count\nA1,Pear,3\n'))
    expect(messageOf(undoOf(next.base, next))).toMatch(/^Stock is filled from/)
    expect(shownIn(ok(takenBack(next.base, next)).base)).toEqual(shownIn(stock))
    // What was written beside it can be undone after a sync.
    const mine = ok(attempt(stock, { edit: 'addField', table: 'Stock', field: { name: 'Extra', kind: 'text' } })),
      synced = ok(sync(mine.base, 'Code,Item,Count\nA1,Pear,3\n'))
    expect(shownIn(ok(undoOf(synced.base, mine)).base)).toEqual(['A1|Pear|3|Note 1'])
    // Making the table is one step, and so is taking it away.
    expect(ok(undoOf(start.base, start)).base).toEqual(crm)
    const deleted = ok(attempt(stock, { edit: 'deleteTable', table: 'Stock' }))
    expect(ok(undoOf(deleted.base, deleted)).base).toEqual(stock)
    const [gone] = next.puts.filter(({ at, after }) => /records\/[^/]+$/.test(at) && after === null)
    expect(messageOf(broughtBack(next.base, [{ place: gone?.at ?? '', puts: next.puts }]))).toMatch(/^Stock is filled/)
  })
  test('sets off no workflows, and workflows cannot write to it', () => {
    const base = made(stock, {
      edit: 'addWorkflow',
      id: 'w_new',
      table: 'Stock',
      name: 'New stock',
      when: 'added',
      on: true,
      steps: [],
    })
    const next = ok(sync(base, 'Code,Item,Count\nZ9,Zest,3\n'))
    expect(due(base, next.base, { puts: next.puts, via: 'sync' })).toEqual([])
    const ctx = { id: () => 'r_x', by: 'w_new', byName: 'New stock', isOwner: false, now: when.now }
    expect(
      messageOf(request(base, [{ edit: 'addRecords', table: 'Stock', records: [{ values: {} }] }], ctx, 'editor')),
    ).toMatch(/filled from/)
  })
  test('is described to agents, and bases from before have none of it', () => {
    const table = describeBase(stock).tables.find(({ name }) => name === 'Stock')
    expect(table).toMatchObject({
      filledFrom: { kind: 'csv', name: 'files.example.com', keeps: false },
      fields: [{ name: 'Code', synced: true }, {}, {}, { name: 'Note' }],
    })
    expect(table?.fields[3]).not.toHaveProperty('synced')
    expect(describeBase(crm).tables[0]).not.toHaveProperty('filledFrom')
    expect(stored(baseShape)(JSON.parse(JSON.stringify(crm)))).toEqual(crm)
  })
  test('can be filled from a view, with the IDs it has there', () => {
    const base = made(withOwner, view('grid', { hidden: ['Secret'] })),
      { table } = shared(base, 'People', 'Shared')
    const there = ok(
      tableFrom(crm, { id: 't_copy', view: 'v_copy', name: 'Copy' }, table, { kind: 'view', name: 'CRM' }, when),
    ).base
    expect(Object.keys(tableNamed(there, 'Copy').records).sort()).toEqual(['r_ada', 'r_bob', 'r_cy'])
    const lost = made(base, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Stage: 'Lost' } }],
    })
    const after = ok(
      broughtIn(there, 't_copy', shared(lost, 'People', 'Shared').table, { kind: 'view', name: 'CRM' }, when),
    ).base
    // An option that nobody has any more stays, for the filters that name it.
    expect(fieldNamed(after, 'Copy', 'Stage')).toMatchObject({
      options: [{ name: 'Customer' }, { name: 'Lost' }, { name: 'Lead' }],
    })
  })
  test('moves few records when one of many moves', () => {
    const lines = (codes: readonly number[]) => `Code\n${codes.map((code) => `K${code}`).join('\n')}\n`,
      all = Array.from({ length: 200 }, (_, at) => at)
    const base = ok(
        tableFrom(crm, { id: 't_stock', view: 'v_stock', name: 'Stock' }, csv(lines(all)), from, when),
      ).base,
      next = ok(sync(base, lines([199, ...all.slice(0, 199)])))
    expect(next.puts).toHaveLength(1)
    expect(shownIn(next.base).slice(0, 2)).toEqual(['K199', 'K0'])
  })
})
