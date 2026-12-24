import { isRefusal, type RawEdit, type Role, tableOf } from '@agent-tables/engine'
import { BaseApp, BaseEditor, type BaseHost, MemoryBase } from '@agent-tables/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { actOn } from '../../../packages/react/src/cells/input.tsx'
import { tilesOf } from '../../../packages/react/src/editor/screens/arcs.ts'
import { DashboardScreen } from '../../../packages/react/src/editor/screens/dashboard.tsx'
import { WidgetDialog } from '../../../packages/react/src/editor/screens/widget-dialog.tsx'
import { draftOf, finished } from '../../../packages/react/src/editor/screens/widget-draft.ts'

const nothing = () => undefined
const show = (element: ReactNode): string => renderToStaticMarkup(element)
const deals: readonly RawEdit[] = [
  {
    edit: 'addTable',
    id: 't_deals',
    name: 'Deals',
    fields: [
      { name: 'Name', kind: 'text' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Won', 'Lost'] },
      { id: 'f_size', name: 'Size', kind: 'number' },
      { id: 'f_hours', name: 'Hours', kind: 'number', format: 'percent' },
      { id: 'f_day', name: 'Day', kind: 'date' },
      { id: 'f_team', name: 'Team', kind: 'text' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Deals',
    records: [
      { id: 'r_acme', values: { Name: 'Acme', Stage: 'Lead', Size: 10, Hours: 0.5, Day: '2026-01-10', Team: 'North' } },
      { values: { Name: 'Bolt', Stage: 'Won', Size: -4, Hours: 0.2, Day: '2026-03-02', Team: 'South' } },
      { values: { Name: 'Core', Stage: 'Won', Size: 5, Day: '2026-03-09', Team: 'North' } },
      { values: { Name: 'Dune' } },
    ],
  },
  {
    edit: 'addTable',
    id: 't_tasks',
    name: 'Tasks',
    fields: [
      { name: 'Task', kind: 'text' },
      { id: 'f_deal', name: 'Deal', kind: 'link', table: 'Deals' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Tasks',
    records: [{ values: { Task: 'Call Acme', Deal: ['r_acme'] } }, { values: { Task: 'Paint the shed' } }],
  },
]
/** A base as somebody with this role has it. */
function hostOf(role: Role, ...edits: readonly RawEdit[]): BaseHost {
  const own = new MemoryBase()
  const done = own.edit([...deals, ...edits])
  if (isRefusal(done)) throw new Error(done.message)
  return Object.assign(Object.create(null), own, { view: () => ({ ...own.view(), role }) }) as BaseHost
}
const screenOf = (host: BaseHost, isApp = false): string => {
  const now = host.view(),
    [page] = Object.values(now.base.dashboards)
  if (page === undefined) throw new Error('No page')
  return show(
    createElement(DashboardScreen, {
      host,
      act: actOn(host),
      now,
      dashboard: page,
      open: nothing,
      goTo: nothing,
      isApp,
    }),
  )
}
const pageWith = (...widgets: readonly object[]): RawEdit => ({
  edit: 'addDashboard',
  id: 'd_1',
  name: 'Desk',
  widgets,
})
const broken = /NaN|undefined|Infinity|\[object/

const sum = { how: 'sum', field: 'Size' }
const charts: readonly (readonly [string, object, readonly string[]])[] = [
  ['radar', { by: 'Stage' }, ['Radar. Lead 1, Won 2, Lost 0, Blank 1.']],
  ['radar', { by: 'Stage', split: 'Team', measure: sum }, ['North', 'data-line="2"']],
  ['funnel', { by: 'Stage' }, ['Funnel. Lead 1, Won 2, 200% of Lead, Lost 0, 0% of Won.']],
  ['treemap', { by: 'Stage' }, ['Treemap. Won 2 (50%), Lead 1 (25%), Blank 1 (25%).']],
  ['sankey', { by: 'Stage', split: 'Team' }, ['Lead to North 1 (25%)', 'Won to South 1 (25%)']],
  ['gauge', { measure: sum, target: 22 }, ['>11<', '50% of 22', 'role="meter"']],
  ['heatmap', { by: 'Stage', split: 'Team' }, ['Heatmap. Lead, North 1']],
  ['waterfall', { by: 'Name', measure: sum }, ['Acme 10', 'Bolt -4', 'Total 11', 'Takes away']],
  ['combined', { by: 'Stage', line: sum }, ['Records', 'Sum of Size', 'Lead, Records 1']],
  [
    'combined',
    { by: 'Day', every: 'month', measure: sum, line: { how: 'average', field: 'Hours' } },
    ['Average of Hours'],
  ],
]
test.each(charts)('a %s is drawn, with words for those who cannot see it', (kind, parts, said) => {
  const page = pageWith({ title: 'W', table: 'Deals', kind, ...parts })
  const html = screenOf(hostOf('owner', page))
  for (const words of said) expect(html).toContain(words)
  expect(html).not.toMatch(broken)
  expect(screenOf(hostOf('viewer', page))).not.toMatch(/arrow keys"|Add a chart/)
  // The same chart is a view of its own.
  const asView = hostOf('owner', {
    edit: 'addView',
    id: 'v_chart',
    table: 'Deals',
    name: 'Drawn',
    kind: 'chart',
    chart: { kind, ...parts },
  })
  const { chart } = asView.view().base.tables.t_deals?.views.v_chart ?? {}
  expect(chart?.kind).toBe(kind)
  const start = createElement(BaseEditor, { host: asView })
  expect(show(start)).toContain('Drawn')
  // Nothing may break when what it shows is gone, or when nothing is there.
  const fields = ['Stage', 'Size', 'Hours', 'Day', 'Team'].map((field) => ({
    edit: 'deleteField',
    table: 'Deals',
    field,
  }))
  expect(screenOf(hostOf('owner', page, ...fields))).toMatch(/A field this needs is gone|Point at/)
  expect(screenOf(hostOf('viewer', page, { edit: 'deleteTable', table: 'Deals' }))).toContain(
    'The table this showed is gone.</p>',
  )
  const { records } = asView.view().base.tables.t_deals ?? { records: {} }
  expect(
    screenOf(
      hostOf('owner', page, {
        edit: 'deleteRecords',
        table: 'Deals',
        records: Object.keys(records).filter((id) => id === 'r_acme'),
      }),
    ),
  ).not.toMatch(broken)
})
test('tiles fill their box, each with its share', () => {
  const tiles = tilesOf([6, 3, 2, 1], 300, 200)
  expect(tiles.map(({ w, h }) => Math.round(w * h))).toEqual([30_000, 15_000, 10_000, 5_000])
  for (const { x, y, w, h } of tiles) {
    expect(x + w).toBeLessThanOrEqual(300.001)
    expect(y + h).toBeLessThanOrEqual(200.001)
  }
  expect(tilesOf([], 300, 200)).toEqual([])
  expect(tilesOf([0, 0], 300, 200)).toEqual([])
})

const flow: RawEdit = {
  edit: 'addWorkflow',
  id: 'w_report',
  table: 'Deals',
  name: 'Report',
  when: 'pressed',
  on: true,
  steps: [{ kind: 'set', values: { Team: { value: 'East' } } }],
}
const desk: readonly RawEdit[] = [
  flow,
  pageWith(
    { title: 'Sales', kind: 'header', text: 'Go through what came in', color: 'teal' },
    {
      title: 'Leads',
      kind: 'review',
      table: 'Deals',
      filter: { rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
      fields: ['Name', { field: 'Size', edits: true }],
      buttons: [{ label: 'Approve', color: 'green', values: { Stage: 'Won' } }],
      comments: true,
    },
    { title: 'Its tasks', kind: 'list', table: 'Tasks', follows: { widget: 'Leads' } },
    {
      title: 'Send the report',
      kind: 'button',
      does: { kind: 'run', workflow: 'Report' },
      follows: { widget: 'Leads' },
    },
    { title: 'Handbook', kind: 'button', does: { kind: 'open', address: 'https://example.com/book' } },
    {
      title: 'New task',
      kind: 'form',
      table: 'Tasks',
      fields: [{ field: 'Task', required: true, label: 'What is to do?' }],
      button: 'Add the task',
      follows: { widget: 'Leads' },
    },
  ),
]
test('a page shows a header, records to go through, buttons and a form', () => {
  const html = screenOf(hostOf('editor', ...desk))
  for (const words of [
    '<h2>Sales</h2>',
    'Go through what came in',
    'aria-label="Deals to go through"',
    '1 of 1',
    'Approve',
    'What is to do?',
    'Add the task',
    'href="https://example.com/book"',
  ])
    expect(html).toContain(words)
  // The list follows the lead that is chosen, and says so.
  expect(html).toContain('Call Acme')
  expect(html).not.toContain('Paint the shed')
  expect(html).not.toMatch(broken)
})
test('somebody who may only read sees why the buttons and the form do nothing', () => {
  const html = screenOf(hostOf('viewer', ...desk))
  expect(html).toContain('Only people who may edit this base can do this.')
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve/)
  expect(html).toContain('<fieldset disabled="">')
  expect(html).not.toMatch(/Menu of Leads|Drag to move/)
})
test('a page says what is gone, and the rest of it works', () => {
  const html = screenOf(
    hostOf(
      'owner',
      ...desk,
      { edit: 'deleteWorkflow', workflow: 'Report' },
      { edit: 'deleteField', table: 'Tasks', field: 'Deal' },
    ),
  )
  expect(html).toContain('The workflow this ran is gone. Change it, or remove it.')
  expect(html).toContain('The link to the records this follows is gone. Change it, or remove it.')
  expect(html).toContain('Approve')
  expect(screenOf(hostOf('owner', ...desk, { edit: 'deleteTable', table: 'Deals' }))).not.toMatch(broken)
})
test('every part of a page can be set up again, also after what it used is gone', () => {
  const host = hostOf(
      'owner',
      ...desk,
      { edit: 'deleteTable', table: 'Tasks' },
      { edit: 'deleteWorkflow', workflow: 'Report' },
    ),
    { base } = host.view(),
    page = base.dashboards.d_1
  if (page === undefined) throw new Error('No page')
  for (const widget of page.widgets) {
    const html = show(
      createElement(WidgetDialog, { base, page, start: draftOf(base, page, widget), save: () => true, close: nothing }),
    )
    expect(html).toContain('Shown as')
    expect(html).not.toMatch(broken)
  }
})
test('what the dialog saves without a change is what was there', () => {
  const all = [
    ...((desk[1]?.widgets ?? []) as readonly object[]),
    ...charts.map(([kind, parts], at) => ({ title: `Chart ${at}`, table: 'Deals', kind, ...parts })),
    {
      title: 'New deal',
      kind: 'button',
      does: { kind: 'add', table: 'Deals', values: { Day: 'today+7', Stage: 'Lead' } },
    },
    { title: 'Notes', kind: 'text', text: '**Hello**' },
    { title: 'All', kind: 'list', table: 'Deals', fields: ['Size'], sorts: [{ field: 'Size', down: true }], top: 3 },
  ]
  const host = hostOf('owner', flow, pageWith(...all)),
    page = host.view().base.dashboards.d_1
  if (page === undefined) throw new Error('No page')
  const again = page.widgets.map((widget) =>
    finished(draftOf(host.view().base, page, widget), host.view().base.tables[tableOf(widget)]),
  )
  // Another page looks at every part of it anew.
  const anew = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(/"(g_\w+)"/g, '"$1x"'))
  expect(host.edit([{ ...pageWith(...anew(again)), id: 'd_2', name: 'Again' }], 'Again')).toBeUndefined()
  expect(host.view().base.dashboards.d_2?.widgets).toEqual(anew(page.widgets))
})

const pages: readonly RawEdit[] = [
  { edit: 'addDashboard', id: 'd_day', name: 'Today', icon: 'calendar', group: 'Work' },
  { edit: 'addDashboard', id: 'd_boss', name: 'Money', role: 'editor' },
  { edit: 'addDashboard', id: 'd_more', name: 'Archive', group: 'Work' },
  { edit: 'setApp', name: 'Sales desk', color: 'teal' },
]
const appFor = (host: BaseHost, page?: string) => show(createElement(BaseApp, { host, page, goTo: nothing }))
test('the app shows the pages for a role, in their groups, and nothing to build with', () => {
  const viewer = appFor(hostOf('viewer', ...pages))
  expect(viewer).toContain('Sales desk')
  expect(viewer).toContain('data-color="teal"')
  expect(viewer.match(/<h2>Work<\/h2>/g)).toHaveLength(1)
  expect(viewer.indexOf('Today')).toBeLessThan(viewer.indexOf('Archive'))
  expect(viewer).not.toContain('Money')
  const editor = appFor(hostOf('editor', ...pages, ...desk), 'd_1')
  expect(editor).toContain('Money')
  expect(editor).toContain('aria-label="Desk"')
  for (const html of [viewer, editor])
    expect(html).not.toMatch(/Workflows|Tables|Add a chart|Add view|Menu of Leads|Drag to/)
  // A page that is not there, or not for this person, gives way to the first one.
  expect(appFor(hostOf('viewer', ...pages), 'd_boss')).toContain('aria-label="Today"')
  expect(appFor(hostOf('viewer'))).toContain('There are no pages here yet')
})
test('the editor lists the pages with their groups', () => {
  const html = show(createElement(BaseEditor, { host: hostOf('editor', ...pages) }))
  expect(html).toContain('<h2>Pages</h2>')
  expect(html).toContain('at-side-group">Work</h3>')
  expect(html).toContain('Money')
})
