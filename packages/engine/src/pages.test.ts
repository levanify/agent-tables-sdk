import { describe, expect, test } from 'vitest'
import { baseFromFile, fileOfBase } from './base-file.ts'
import type { RawEdit } from './change.ts'
import { chartOf, isSameUnit, lineOf, rowsOf, stepsOf } from './charts.ts'
import { describeBase } from './describe.ts'
import {
  type Base,
  base as baseShape,
  type ChartWidget,
  chartKinds,
  type Dashboard,
  isChart,
  type ReviewWidget,
  type Widget,
} from './model.ts'
import {
  groupedPages,
  lostIn,
  onlyFor,
  opensAsApp,
  pagesFor,
  problemsOf,
  reviewed,
  reviewedName,
  writable,
} from './pages.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'
import { attempt, crm, fieldNamed, made, tableNamed } from './testing.ts'

const day = { place: { x: 0, y: 0, w: 4, h: 4 }, wide: false }
/** Tasks of people, one workflow for a person and one for the whole base. */
const team = made(
  { ...crm, people: { u_ann: { id: 'u_ann', name: 'Ann' } } },
  {
    edit: 'addTable',
    id: 't_tasks',
    name: 'Tasks',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Person', kind: 'link', table: 'People' },
      { name: 'Due', kind: 'date' },
      { name: 'Owner', kind: 'person' },
      { name: 'Hours', kind: 'number' },
      { name: 'Done', kind: 'checkbox' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Tasks',
    records: [
      { id: 'r_call', values: { Name: 'Call', Person: ['r_ada'], Hours: 2, Due: '2026-01-10' } },
      { id: 'r_mail', values: { Name: 'Mail', Person: ['r_bob'], Hours: 1, Due: '2026-03-10' } },
      { id: 'r_plan', values: { Name: 'Plan', Hours: 4 } },
    ],
  },
  {
    edit: 'addWorkflow',
    id: 'w_welcome',
    name: 'Welcome',
    table: 'People',
    when: 'pressed',
    steps: [{ kind: 'comment', text: 'Welcome {Name}' }],
  },
  {
    edit: 'addWorkflow',
    id: 'w_report',
    name: 'Report',
    table: 'People',
    when: 'pressed',
    steps: [{ kind: 'add', table: 'Tasks', values: { Name: 'Write the report' } }],
  },
)
const addPage = (widgets: readonly object[], more: object = {}): RawEdit => ({
  edit: 'addDashboard',
  id: 'd_desk',
  name: 'Desk',
  widgets,
  ...more,
})
const paged = (widgets: readonly object[], more?: object) => made(team, addPage(widgets, more))
const pageOf = (base: Base, id = 'd_desk') => base.dashboards[id] as Dashboard
const refused = (...edits: readonly RawEdit[]): string => {
  const done = attempt(team, ...edits)
  if (!isRefusal(done)) throw new Error('This was not refused')
  return done.message
}
const problem = (widget: object) => refused(addPage([{ title: 'W', table: 'People', ...widget }]))

const charts = {
  radar: { by: 'Stage', split: 'Active', measure: { how: 'average', field: 'Deal' } },
  funnel: { by: 'Stage', measure: { how: 'sum', field: 'Deal' } },
  treemap: { by: 'Company', top: 4, measure: { how: 'count' } },
  sankey: { by: 'Stage', split: 'Company', measure: { how: 'count' } },
  gauge: { measure: { how: 'sum', field: 'Deal' }, target: 5000 },
  heatmap: { by: 'Stage', split: 'Tags', measure: { how: 'count' } },
  waterfall: { by: 'Next call', every: 'month', measure: { how: 'sum', field: 'Deal' } },
  combined: { by: 'Stage', measure: { how: 'count' }, line: { how: 'sum', field: 'Deal' } },
} as const
const chartIn = (kind: keyof typeof charts, more: object = {}, base = team) => {
  const page = made(base, addPage([{ title: 'W', kind, table: 'People', ...charts[kind], ...more }])),
    widget = pageOf(page).widgets[0] as ChartWidget,
    table = tableNamed(page, 'People')
  return { base: page, widget, table, data: chartOf(page, table, widget, rowsOf(page, table, widget)) }
}
const said = (points: readonly { readonly name: string; readonly text: string }[]) =>
  points.map(({ name, text }) => `${name} ${text}`)

describe('kinds of charts', () => {
  test.each(Object.keys(charts) as (keyof typeof charts)[])('an agent reads a %s and can write it back', (kind) => {
    const { base } = chartIn(kind),
      page = describeBase(base).dashboards[0]
    expect(page?.widgets[0]).toMatchObject({ kind, table: 'People', ...charts[kind] })
    const again = made(team, addPage(page?.widgets ?? []))
    expect(again.dashboards).toEqual(base.dashboards)
  })
  test('a funnel goes through the stages in their order, without those who are at none', () => {
    expect(said(chartIn('funnel').data.points)).toEqual(['Lead $100.10', 'Customer $1,200.20', 'Lost $0.00'])
  })
  test('a sankey says how much goes from one field to the other', () => {
    const { points, series } = chartIn('sankey').data
    expect(series.map(({ name }) => name)).toEqual(['Acme', 'Blank'])
    expect(points.map(({ name, parts }) => [name, ...parts.map(({ value }) => value)])).toEqual([
      ['Lead', 1, 0],
      ['Customer', 1, 0],
      ['Lost', 0, 0],
      ['Blank', 0, 1],
    ])
  })
  test('a waterfall starts each step where the last one ended, and shows quiet months', () => {
    const { points } = chartIn('waterfall').data
    expect(points.map(({ name }) => name)).toEqual(['Dec 2025', 'Jan 2026', 'Feb 2026', 'Blank'])
    expect(stepsOf(points).at(-1)?.to).toBeCloseTo(1300.3)
    expect(stepsOf(points)[3]?.from).toBeCloseTo(100.1)
  })
  test('the parts that a treemap or sankey leaves out come together, so the whole is right', () => {
    const { points, more } = chartIn('treemap', { by: 'Name', top: 1 }).data
    expect(more).toBe(0)
    expect(points.map(({ name, value }) => [name, value])).toEqual([
      ['Ada', 1],
      ['Other', 2],
    ])
  })
  test('columns and a line share an axis only when they count the same thing', () => {
    const { base, table, widget, data } = chartIn('combined'),
      deal = fieldNamed(base, 'People', 'Deal').id
    expect(said(lineOf(base, table, widget.line ?? { how: 'count' }, data.points))).toEqual([
      'Lead $100.10',
      'Customer $1,200.20',
      'Lost $0.00',
      'Blank $0.00',
    ])
    expect(isSameUnit(table, widget.measure, widget.line ?? { how: 'count' })).toBe(false)
    expect(isSameUnit(table, { how: 'sum', field: deal }, { how: 'average', field: deal })).toBe(true)
  })
  test('a heatmap has room for more columns than there are colors', () => {
    const base = made(crm, {
      edit: 'addRecords',
      table: 'People',
      records: Array.from({ length: 12 }, (_, at) => ({ values: { Name: `P${at}`, Stage: 'Lead' } })),
    })
    expect(chartIn('heatmap', { split: 'Name' }, base).data.series).toHaveLength(15)
  })
  test('what is missing or does not fit is said', () => {
    expect(problem({ kind: 'sankey', by: 'Stage' })).toBe(
      '"W" needs a second field in "split", for where each part leads to',
    )
    expect(problem({ kind: 'heatmap', by: 'Stage' })).toBe('"W" needs a second field in "split", for its columns')
    expect(problem({ kind: 'gauge' })).toBe('"W" needs a target to be measured against')
    expect(problem({ kind: 'combined', by: 'Stage' })).toBe('"W" needs a second measure in "line"')
    expect(problem({ kind: 'funnel', by: 'Stage', measure: { how: 'average', field: 'Deal' } })).toBe(
      '"W" cannot show the average, because only counts and sums add up',
    )
    expect(problem({ kind: 'radar', by: 'Stage', target: 1 })).toBe('"W" is a radar, which has no "target"')
  })
  test.each(Object.keys(charts) as (keyof typeof charts)[])('a %s says so when its field is gone', (kind) => {
    const { base } = chartIn(kind),
      lost = made(
        base,
        { edit: 'deleteField', table: 'People', field: 'Deal' },
        ...(['Stage', 'Company', 'Next call'] as const).map((field) => ({
          edit: 'deleteField' as const,
          table: 'People',
          field,
        })),
      ),
      page = pageOf(lost),
      [widget] = page.widgets as readonly [Widget]
    expect(lostIn(lost, page, widget)).toBe('A field this needs is gone.')
    expect(describeBase(lost).dashboards[0]?.problems).toEqual(['"W": A field this needs is gone.'])
  })
})

describe('a chart as a view', () => {
  const view = (base: Base) => Object.values(tableNamed(base, 'People').views).find(({ kind }) => kind === 'chart')
  const add = (more: object = {}): RawEdit => ({
    edit: 'addView',
    id: 'v_chart',
    table: 'People',
    name: 'Chart',
    kind: 'chart',
    ...more,
  })
  test('it starts with bars of the first choice, and takes every setting of a chart on a page', () => {
    expect(describeBase(made(team, add())).tables[1]?.views[1]).toMatchObject({
      kind: 'chart',
      chart: { kind: 'bars', by: 'Stage', measure: { how: 'count' } },
    })
    for (const kind of chartKinds) {
      if (!(kind in charts)) continue
      const chart = { kind, ...charts[kind as keyof typeof charts] },
        base = made(team, add({ chart })),
        read = describeBase(base).tables[1]?.views[1] as { readonly chart: object }
      expect(read.chart).toEqual(chart)
      expect(tableNamed(made(team, add({ chart: read.chart })), 'People').views).toEqual(
        tableNamed(base, 'People').views,
      )
    }
  })
  test('it draws the records that the view shows', () => {
    const base = made(team, add({ filter: { rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] } })),
      table = tableNamed(base, 'People'),
      chart = view(base)
    if (chart?.chart === undefined) throw new Error('No chart')
    const { points } = chartOf(base, table, chart.chart, rowsOf(base, table, { filter: chart.filter }))
    expect(points.map(({ value }) => value)).toEqual([1, 0, 0])
  })
  test('a deleted field leaves the view, and changing its name keeps the chart', () => {
    const base = made(
      team,
      add({ chart: { kind: 'sankey', by: 'Stage', split: 'Company' } }),
      { edit: 'deleteField', table: 'People', field: 'Company' },
      { edit: 'changeView', table: 'People', view: 'Chart', name: 'Flow' },
    )
    expect(view(base)).toMatchObject({ name: 'Flow', chart: { kind: 'sankey' } })
    expect(() => describeBase(base)).not.toThrow()
    const next = made(base, { edit: 'changeView', table: 'People', view: 'Flow', chart: { kind: 'pie', by: 'Stage' } })
    expect(view(next)?.chart).toMatchObject({ kind: 'pie' })
  })
  test('only a chart takes chart settings', () => {
    expect(refused(add({ kind: 'grid', chart: { kind: 'pie', by: 'Stage' } }))).toBe('Only a chart has "chart"')
    expect(refused(add({ chart: { kind: 'gauge', by: 'Stage', target: 1 } }))).toBe(
      'The chart is a gauge, which has no "by"',
    )
  })
})

const desk = [
  { title: 'Sales desk', kind: 'header', text: 'Every new lead', color: 'teal' },
  {
    id: 'g_leads',
    title: 'Leads',
    kind: 'review',
    table: 'People',
    filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
    sorts: [{ field: 'Name', down: false }],
    fields: [
      { field: 'Name', edits: false },
      { field: 'Deal', edits: true },
    ],
    buttons: [
      { label: 'Approve', color: 'green', values: { Stage: 'Customer', 'Next call': 'today+7' } },
      { label: 'Clear', values: { Deal: null, Active: false } },
    ],
    comments: true,
  },
  { title: 'Tasks', kind: 'list', table: 'Tasks', fields: ['Name'], follows: { widget: 'g_leads', link: 'Person' } },
  {
    title: 'New task',
    kind: 'form',
    table: 'Tasks',
    fields: [
      { field: 'Name', required: true, label: 'What is to do?' },
      { field: 'Due', required: false },
    ],
    values: { Owner: ['me'], Due: 'today' },
    button: 'Add the task',
    follows: { widget: 'g_leads', link: 'Person' },
  },
  {
    title: 'Say welcome',
    kind: 'button',
    does: { kind: 'run', workflow: 'Welcome' },
    follows: { widget: 'g_leads' },
  },
  { title: 'Write the report', kind: 'button', text: 'Once a week', does: { kind: 'run', workflow: 'Report' } },
  { title: 'Help', kind: 'button', does: { kind: 'open', address: 'https://example.com/help' } },
  {
    title: 'Call later',
    kind: 'button',
    does: { kind: 'add', table: 'Tasks', values: { Name: 'Call', Done: false } },
    follows: { widget: 'g_leads', link: 'Person' },
  },
] as const

describe('app pages', () => {
  test('an agent builds a whole page, reads it, and can write it back', () => {
    const settings = { icon: 'people', group: 'Sales', role: 'commenter' },
      base = paged(desk, settings),
      page = describeBase(base).dashboards[0]
    expect(page).toMatchObject({ name: 'Desk', ...settings, widgets: desk })
    expect(page).not.toHaveProperty('problems')
    expect(made(team, addPage(page?.widgets ?? [], settings)).dashboards).toEqual(base.dashboards)
  })
  test('reviews are found by title, and the link by itself', () => {
    const base = paged([
      { title: 'Leads', kind: 'review', table: 'People' },
      { title: 'Tasks', kind: 'bars', by: 'Name', table: 'Tasks', follows: { widget: 'Leads' } },
      { title: 'The deal', kind: 'number', table: 'People', follows: { widget: 'Leads' } },
    ])
    const [review, tasks, deal] = pageOf(base).widgets as readonly [Widget, ChartWidget, ChartWidget]
    expect(tasks.follows).toEqual({ widget: review.id, link: fieldNamed(base, 'Tasks', 'Person').id })
    expect(deal.follows).toEqual({ widget: review.id })
  })
  test('what follows the chosen record shows only what belongs to it', () => {
    const base = paged(desk),
      page = pageOf(base),
      tasks = tableNamed(base, 'Tasks'),
      list = page.widgets[2] as ChartWidget,
      chosen = reviewed(base, page, {}).get('g_leads')
    expect(chosen?.row?.id).toBe('r_ada')
    const shown = (record: string | undefined) =>
      onlyFor(base, tasks, rowsOf(base, tasks, list), { link: list.follows?.link, record }).map(({ id }) => id)
    expect(shown('r_ada')).toEqual(['r_call'])
    expect(shown('r_bob')).toEqual(['r_mail'])
    expect(shown(undefined)).toEqual([])
  })
  test('the next record comes up after a button took the last one off the list', () => {
    const everyone = [{ id: 'g_all', title: 'All', kind: 'review', table: 'People', filter: filled }],
      base = paged(everyone),
      seen = (now: Base, choice: { record: string; at: number; moves?: boolean }) =>
        reviewed(now, pageOf(now), { g_all: choice }).get('g_all')?.row?.id
    const left = made(base, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Stage: null } }] })
    expect(seen(base, { record: 'r_ada', at: 0 })).toBe('r_ada')
    expect(seen(left, { record: 'r_ada', at: 0, moves: true })).toBe('r_bob')
    // Somebody who is typing in it keeps it.
    expect(seen(left, { record: 'r_ada', at: 0 })).toBe('r_ada')
    const gone = made(base, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] })
    expect(seen(gone, { record: 'r_ada', at: 0 })).toBe('r_bob')
    // What follows the review says whose it is.
    const review = pageOf(left).widgets[0] as ReviewWidget
    expect(reviewedName(left, review, reviewed(left, pageOf(left), {}).get('g_all'))).toBe('Bob')
    expect(reviewedName(left, review, undefined)).toBeUndefined()
  })
  test('a button writes today, who pressed it, and blanks', () => {
    const base = paged(desk),
      form = pageOf(base).widgets[3] as Extract<Widget, { kind: 'form' }>,
      review = pageOf(base).widgets[1] as ReviewWidget
    const named = (table: string, values: Parameters<typeof writable>[2]) =>
      Object.fromEntries(
        Object.entries(writable(base, tableNamed(base, table), values, 'u_ann')).map(([id, value]) => [
          tableNamed(base, table).fields[id]?.name,
          value,
        ]),
      )
    expect(named('Tasks', form.values ?? {})).toEqual({
      Owner: ['u_ann'],
      Due: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    })
    expect(named('People', review.buttons?.[1]?.values ?? {})).toEqual({ Deal: null, Active: null })
  })
  test('what does not work is refused with a way out', () => {
    const button = (does: object, more: object = {}) =>
      refused(addPage([{ title: 'B', kind: 'button', does, ...more }]))
    expect(button({ kind: 'run', workflow: 'Welcome' })).toBe(
      'Welcome works on a record, so "B" has to follow a review',
    )
    expect(button({ kind: 'run', workflow: 'Nope' })).toContain('There is no workflow "Nope"')
    expect(button({ kind: 'open', address: 'javascript:alert(1)' })).toContain('https://')
    expect(button({ kind: 'page', page: 'Nope' })).toContain('There is no page "Nope"')
    expect(refused(addPage([{ title: '', kind: 'button', does: { kind: 'run', workflow: 'Report' } }]))).toContain(
      'needs a title',
    )
    const people = { title: 'P', kind: 'review', table: 'People' },
      companies = { title: 'C', kind: 'review', table: 'Companies' }
    expect(refused(addPage([companies, { title: 'T', kind: 'list', table: 'Tasks', follows: { widget: 'C' } }]))).toBe(
      'Tasks has no link to Companies, so nothing can follow it',
    )
    expect(
      refused(
        addPage([
          { ...people, follows: { widget: 'C' } },
          { ...companies, follows: { widget: 'P' } },
        ]),
      ),
    ).toBe('Reviews cannot follow each other in a circle')
    expect(problem({ kind: 'review', fields: [{ field: 'Name', required: true }] })).toBe(
      'The fields of a review have no "required"',
    )
    expect(refused(addPage([{ title: 'L', kind: 'form', table: 'Tasks', fields: ['Name', 'Name'] }]))).toBe(
      'Name is there twice',
    )
  })
  test('a page goes on after a workflow, field, table, page or option it uses is deleted', () => {
    const base = made(paged(desk), addPage([], { id: 'd_help', name: 'Help' }), {
      edit: 'changeDashboard',
      dashboard: 'Desk',
      widgets: [
        ...pageOf(paged(desk)).widgets,
        { title: 'Go', kind: 'button', does: { kind: 'page', page: 'Help' }, id: 'g_go' },
      ],
    })
    const lost = made(
      base,
      { edit: 'deleteWorkflow', workflow: 'Welcome' },
      { edit: 'deleteDashboard', dashboard: 'Help' },
      { edit: 'deleteField', table: 'Tasks', field: 'Person' },
      { edit: 'deleteField', table: 'People', field: 'Stage' },
    )
    expect(problemsOf(lost, pageOf(lost))).toEqual([
      '"Tasks": The link to the records this follows is gone.',
      '"New task": The link to the records this follows is gone.',
      '"Say welcome": The workflow this ran is gone.',
      '"Call later": The link to the records this follows is gone.',
      '"Go": The page this opened is gone.',
    ])
    const empty = made(lost, { edit: 'deleteTable', table: 'Tasks' })
    expect(problemsOf(empty, pageOf(empty))[0]).toBe('"Tasks": The table this showed is gone.')
    const none = made(empty, { edit: 'deleteTable', table: 'People' })
    expect(problemsOf(none, pageOf(none))).toContain('"Leads": The table this showed is gone.')
    for (const now of [lost, empty, none]) {
      expect(() => describeBase(now)).not.toThrow()
      expect(() => reviewed(now, pageOf(now), {})).not.toThrow()
      // The page can still be built on: what is there is kept as it is.
      const { widgets } = pageOf(now),
        next = made(now, {
          edit: 'changeDashboard',
          dashboard: 'Desk',
          widgets: widgets.map((one) => ({ ...one, ...day })),
        })
      expect(pageOf(next).widgets).toHaveLength(widgets.length)
    }
  })
  test('pages have an icon, a group, an order and the role they are for', () => {
    const page = (id: string, name: string, more: object) => addPage([], { id, name, ...more }),
      base = made(
        team,
        page('d_a', 'A', { group: 'Sales' }),
        page('d_b', 'B', { role: 'editor' }),
        page('d_c', 'C', { group: 'Sales', before: 'A' }),
        page('d_d', 'D', { icon: 'star' }),
      )
    const names = (role: 'viewer' | 'editor', of = base) => pagesFor(of, role).map(({ name }) => name)
    expect(names('editor')).toEqual(['C', 'A', 'B', 'D'])
    expect(names('viewer')).toEqual(['C', 'A', 'D'])
    expect(groupedPages(pagesFor(base, 'editor')).map(({ name, pages }) => [name, pages.length])).toEqual([
      ['Sales', 2],
      [undefined, 2],
    ])
    const moved = made(base, { edit: 'changeDashboard', dashboard: 'D', before: 'C', icon: null, group: 'Sales' })
    expect(names('editor', moved)).toEqual(['D', 'C', 'A', 'B'])
    expect(moved.dashboards.d_d).toEqual({
      ...base.dashboards.d_d,
      order: expect.any(Number),
      group: 'Sales',
      icon: undefined,
    })
    const renamed = made(moved, { edit: 'changeDashboard', dashboard: 'B', name: 'Bee' })
    expect(renamed.dashboards.d_b).toEqual({ ...base.dashboards.d_b, name: 'Bee' })
  })
  test('the app has a name and a color, and can be what people below editor see', () => {
    const base = made(paged(desk), { edit: 'setApp', name: 'Sales desk', color: 'teal', opens: true })
    expect(describeBase(base)).toMatchObject({ app: { name: 'Sales desk', color: 'teal', opens: true } })
    expect(opensAsApp(base, 'viewer')).toBe(true)
    expect(opensAsApp(base, 'editor')).toBe(false)
    expect(opensAsApp(made(base, { edit: 'deleteDashboard', dashboard: 'Desk' }), 'viewer')).toBe(false)
    const plain = made(base, { edit: 'setApp', name: null, color: null, opens: false })
    expect(plain).not.toHaveProperty('app')
  })
})
const filled = { rules: [{ field: 'Stage', test: 'filled' }] }

describe('what is stored', () => {
  test('a base from before opens as it was', () => {
    const old = {
      ...crm,
      dashboards: {
        d_1: {
          id: 'd_1',
          name: 'Old',
          order: 1,
          widgets: [
            { id: 'g_1', title: '', wide: false, kind: 'text', text: 'Hi' },
            { id: 'g_2', title: '', wide: true, kind: 'number', table: 't_people', measure: { how: 'count' } },
          ],
        },
      },
    }
    const base = stored(baseShape)(old)
    expect(base).toEqual(old)
    expect(pagesFor(base, 'viewer')).toHaveLength(1)
    expect(opensAsApp(base, 'viewer')).toBe(false)
  })
  test('pages go along in a file, without the people that their buttons name', () => {
    const widgets = [
        ...desk,
        { title: 'Mine', kind: 'button', does: { kind: 'add', table: 'Tasks', values: { Name: 'X', Owner: 'Ann' } } },
      ],
      base = made(paged(widgets, { icon: 'star' }), { edit: 'setApp', name: 'Sales desk' }),
      file = fileOfBase('Sales', base)
    expect(JSON.stringify(file)).not.toContain('u_ann')
    const read = baseFromFile(JSON.parse(JSON.stringify(file)), 'u_ben')
    if (isRefusal(read)) throw new Error(read.message)
    expect(read.base.app).toEqual({ name: 'Sales desk' })
    expect(pageOf(read.base).widgets.map(({ kind }) => kind)).toEqual(widgets.map(({ kind }) => kind))
    expect(problemsOf(read.base, pageOf(read.base))).toEqual([])
  })
  test('a page that lost its table can still leave and come back', () => {
    const base = made(paged(desk), { edit: 'deleteTable', table: 'Tasks' }),
      read = baseFromFile(JSON.parse(JSON.stringify(fileOfBase('Sales', base))), 'u_ben')
    expect(isRefusal(read) ? read.message : pageOf(read.base).widgets.filter(isChart)).toHaveLength(1)
  })
})
