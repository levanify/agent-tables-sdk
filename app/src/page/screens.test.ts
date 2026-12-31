import {
  type Base,
  type Dashboard,
  emptyBase,
  type Form,
  idsFrom,
  isRefusal,
  openForm,
  type RawEdit,
  request,
} from '@agent-tables/engine'
import { type BaseView, FormPage } from '@agent-tables/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { worked } from '../../../packages/engine/src/base.testing.ts'
import { Markdown } from '../../../packages/react/src/cells/rich.tsx'
import { DashboardScreen } from '../../../packages/react/src/editor/screens/dashboard.tsx'
import { FormScreen } from '../../../packages/react/src/editor/screens/form.tsx'

const context = { id: idsFrom('screens'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const done = request(base, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const view = (base: Base, role: BaseView['role'] = 'owner'): BaseView => ({
  id: 'a_1',
  title: 'Base',
  base,
  revision: 1,
  role,
  limited: false,
  me: { id: 'u_ann', name: 'Ann' },
  people: [],
  waiting: 0,
  connected: true,
  closed: undefined,
  canUndo: false,
  canRedo: false,
  notices: [],
})
const deals = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_deals',
    name: 'Deals',
    fields: [
      { name: 'Name', kind: 'text' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Won', 'Lost'] },
      { id: 'f_size', name: 'Size', kind: 'number' },
      { id: 'f_day', name: 'Day', kind: 'date' },
      { id: 'f_team', name: 'Team', kind: 'text' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Deals',
    records: [
      { values: { Name: 'Acme', Stage: 'Lead', Size: 10, Day: '2026-01-10', Team: 'North' } },
      { values: { Name: 'Bolt', Stage: 'Won', Size: -4, Day: '2026-03-02', Team: 'South' } },
      { values: { Name: 'Core', Stage: 'Won', Size: 0.5, Day: '2026-03-09' } },
      { values: { Name: 'Dune' } },
    ],
  },
)
const show = (element: ReactNode) => renderToStaticMarkup(element)
const nothing = () => undefined

const sum = { how: 'sum', field: 'Size' }
const kinds: readonly (readonly [string, object, readonly string[]])[] = [
  ['number', { measure: sum, target: 13, compare: { field: 'Day', every: 'year' } }, ['of 13']],
  ['bars', { by: 'Stage' }, ['Bars. Lead 1, Won 2, Lost 0, Blank 1.']],
  ['bars', { by: 'Stage', split: 'Team', measure: sum }, ['North', 'South']],
  ['bars', { by: 'Stage', split: 'Team', stacked: true, measure: sum }, ['North', 'South']],
  ['columns', { by: 'Day', every: 'month' }, ['Columns. Jan 2026 1, Feb 2026 0, Mar 2026 2, Blank 1.']],
  ['columns', { by: 'Day', every: 'month', split: 'Stage', stacked: true, measure: sum }, ['Lead', 'Won']],
  ['line', { by: 'Day', split: 'Stage', measure: { how: 'average', field: 'Size' } }, ['data-line="2"']],
  ['area', { by: 'Day', every: 'week', split: 'Stage' }, ['Areas. Week of 2026-01-05 1']],
  ['pie', { by: 'Stage' }, ['Pie. Lead 1 (25%), Won 2 (50%), Blank 1 (25%).']],
  ['donut', { by: 'Name', top: 2, measure: sum }, ['Ring. Acme 10']],
  ['scatter', { x: 'Day', y: 'Size', split: 'Team' }, ['3 records by Day, from 2026-01-10 to 2026-03-09, and Size.']],
  ['pivot', { by: 'Stage', split: 'Team' }, ['aria-label="Won, South: 1"', 'aria-label="Total, North: 1"']],
  ['list', { fields: ['Size'], sorts: [{ field: 'Size', down: true }], top: 2 }, ['Acme', 'and 2 more']],
  ['text', { table: undefined, text: '**Hello**' }, ['<strong>Hello</strong>']],
]
test.each(kinds)('a %s is drawn, with words for those who cannot see it', (kind, parts, said) => {
  const base = made(deals, {
    edit: 'addDashboard',
    id: 'd_1',
    name: 'D',
    widgets: [{ title: 'W', table: 'Deals', kind, ...parts }],
  })
  const screen = (role: BaseView['role'], next = base) =>
    show(
      createElement(DashboardScreen, {
        host: {} as never,
        goTo: nothing,
        act: () => true,
        now: view(next, role),
        dashboard: next.dashboards.d_1 as Dashboard,
        open: nothing,
      }),
    )
  const html = screen('owner')
  for (const words of said) expect(html).toContain(words)
  expect(html).not.toMatch(/NaN|undefined|Infinity/)
  expect(html).toContain('Resize W with the arrow keys')
  expect(screen('viewer')).not.toMatch(/arrow keys"|Add a chart/)
  // Nothing may break when what it shows is gone.
  const fields = ['Stage', 'Size', 'Day', 'Team'].map((field) => ({ edit: 'deleteField', table: 'Deals', field }))
  screen('owner', made(base, ...fields))
  screen('owner', made(base, { edit: 'deleteTable', table: 'Deals' }))
})

const asking = made(deals, {
  edit: 'addForm',
  id: 'm_1',
  table: 'Deals',
  name: 'Ask us',
  open: true,
  cover: 'teal',
  next: 'https://example.com/thanks',
  limit: 3,
  questions: [
    { field: 'Name', required: true },
    { field: 'Stage', look: 'buttons', options: ['Lead', 'Won'] },
    { field: 'Team', hidden: true },
    { heading: 'How big', page: true },
    { field: 'Size', when: { match: 'any', rules: [{ field: 'Stage', test: 'is', value: 'Won' }] } },
    { field: 'Day' },
  ],
})
test('a form shows one page at a time, with what the address brought', () => {
  const open = openForm(asking, 'm_1')
  if (isRefusal(open)) throw new Error(open.message)
  const html = show(
    createElement(FormPage, { open, address: 'prefill_Name=Ada&prefill_Stage=Won', send: async () => undefined }),
  )
  expect(html).toContain('Page 1 of 2')
  expect(html).toContain('value="Ada"')
  expect(html).toMatch(/type="radio"[^>]*checked=""[^>]*\/>Won/)
  expect(html).not.toMatch(/Lost|Team|How big|>Send</)
})
test('the person who sets up a form sees where it sends people', () => {
  const html = show(
    createElement(FormScreen, {
      host: { formAddress: () => 'https://tables.test/#form/a/m_1' } as never,
      act: () => true,
      now: view(asking),
      form: asking.forms.m_1 as Form,
    }),
  )
  expect(html).toContain('After sending, people leave for example.com')
  expect(html).toContain('Nothing you send here is saved')
  expect(html).toContain('?prefill_Name=')
})

test('Markdown becomes elements, and nothing in it runs', () => {
  const html = (text: string) => show(createElement(Markdown, { text }))
  expect(
    html(
      '# Plan\n\nSome **bold**, _soft_ and `code`.\nNext line\n\n- one\n  - deeper\n- [x] two\n\n3. third\n\n> said\n\n---',
    ),
  ).toBe(
    '<div class="at-rich"><p role="heading" aria-level="4" data-level="1">Plan</p>' +
      '<p><span>Some <strong>bold</strong>, <em>soft</em> and <code>code</code>.</span><span><br/>Next line</span></p>' +
      '<ul><li data-box="false">one</li><li data-box="false" style="margin-inline-start:1.4em">deeper</li>' +
      '<li data-box="true"><input type="checkbox" disabled="" aria-label="Done" checked=""/>two</li></ul>' +
      '<ol start="3"><li data-box="false">third</li></ol><blockquote><p><span>said</span></p></blockquote><hr/></div>',
  )
  expect(html('~~old~~, see https://e.com/a_b. (https://e.com/c)')).toContain(
    '<s>old</s>, see <a href="https://e.com/a_b" target="_blank" rel="noreferrer noopener">https://e.com/a_b</a>. (<a',
  )
  const bad = html('<script>alert(1)</script> [x](javascript:alert(1)) [y](data:text/html,1) [z](https://e.com/a)')
  expect(bad).not.toMatch(/<script|href="(?!https:\/\/e\.com)/)
  expect(bad).toContain('href="https://e.com/a"')
  // Text that is made to be slow or deep.
  const started = worked()
  for (const piece of ['[', '**a ', '>', '`', '*a', '_a', '- ', '  - a\n', '~~a', '[a](', '* ', '>\n', 'http://a'])
    html(piece.repeat(20_000 / piece.length))
  expect(worked() - started).toBeLessThan(5_000)
})
