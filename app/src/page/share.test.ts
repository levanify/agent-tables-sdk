import { pretendPeople } from '@agent-access/client/testing'
import type { RawEdit } from '@agent-tables/engine'
import { SharedView, VisitedView } from '@agent-tables/react'
import { createTables, peopleOf } from '@agent-tables/server'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { LinksDialog } from '../../../packages/react/src/editor/dialogs/links-dialog.tsx'
import { SyncBar, SyncDialog } from '../../../packages/react/src/editor/dialogs/sync.tsx'
import { RecordPanel } from '../../../packages/react/src/editor/record-panel.tsx'
import { MemoryBase } from '../../../packages/react/src/memory-base.ts'
import { ViewPage } from './view-page.tsx'

const origin = 'http://localhost:4500',
  show = (element: ReactNode) => renderToStaticMarkup(element)
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close()
  vi.unstubAllGlobals()
})
const views: readonly (readonly [kind: string, settings: object])[] = [
  ['grid', { groups: [{ field: 'Stage', down: false }] }],
  ['kanban', { group: 'Stage' }],
  ['kanban', { group: 'Boss' }],
  ['calendar', { start: 'Day' }],
  ['timeline', { start: 'Day', end: 'Last day', group: 'Stage' }],
  ['gallery', {}],
  ['gantt', { start: 'Day', end: 'Last day' }],
  ['map', { place: 'Site' }],
  ['list', {}],
]
/** A server with one person, whose page asks it as a browser would. */
async function setUp() {
  const people = pretendPeople(peopleOf(origin)),
    { cookie } = people.person('Ann', people.organization('Studio'))
  const { app, close } = createTables({ people, database: ':memory:', origin, secret: 'a secret for tests' })
  closing.push(close)
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { Origin: origin, ...(init.headers as Record<string, string>) } }),
  )
  const send = async (path: string, body?: object) => {
    const response = await app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const answer = z.looseObject({}).parse(await response.json())
    if (!response.ok) throw new Error(JSON.stringify(answer))
    return answer
  }
  const { id } = await send('/api/bases', { title: 'Private title' }),
    path = `/api/bases/${id}`
  let revision = 0
  const edit = async (...edits: readonly RawEdit[]) => {
    const sent = { changeId: `change-${revision}`, baseRevision: revision, session: 'session-1', says: 'Test', edits }
    await send(`${path}/changes`, sent)
    revision++
  }
  const { revision: first } = await send(path)
  revision = Number(first)
  await edit(
    {
      edit: 'addTable',
      name: 'Tasks',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Stage', kind: 'choice', options: ['Open', 'Done'] },
        { name: 'Day', kind: 'date' },
        { name: 'Last day', kind: 'date' },
        { name: 'Cost', kind: 'number' },
        { name: 'Site', kind: 'location' },
        { name: 'Mood', kind: 'text', ai: { prompt: 'Is {Cost} much?', when: 'hand' } },
      ],
    },
    { edit: 'addField', table: 'Tasks', field: { name: 'Boss', kind: 'link', table: 'Tasks' } },
    {
      edit: 'addRecords',
      table: 'Tasks',
      records: [
        {
          id: 'r_plan',
          values: {
            Name: 'Plan it',
            Stage: 'Open',
            Day: '2026-01-05',
            'Last day': '2026-01-07',
            Cost: 77,
            Site: '1.35, 103.8',
          },
        },
        { id: 'r_do', values: { Name: 'Do it', Stage: 'Done', Day: '2026-01-06', 'Last day': '2026-01-09' } },
      ],
    },
    { edit: 'setValues', table: 'Tasks', records: [{ id: 'r_do', values: { Boss: ['r_plan'] } }] },
    { edit: 'addComment', table: 'Tasks', record: 'r_plan', text: 'Between us' },
  )
  const share = async (view: string, settings: object = {}) => {
    const { address } = await send(`${path}/links`, { table: 'Tasks', view, ...settings })
    const visited = await VisitedView.open(String(address).split('#view/')[1] ?? '')
    closing.push(visited.close)
    return visited
  }
  return { edit, share }
}

test('a shared view of each kind shows its records, and nothing to change them with', async () => {
  const { edit, share } = await setUp()
  for (const [at, [kind, settings]] of views.entries()) {
    await edit({ edit: 'addView', table: 'Tasks', name: `View ${at}`, kind, hidden: ['Cost'], ...settings })
    const visited = await share(`View ${at}`),
      page = show(createElement(ViewPage, { visited }))
    // A calendar opens on this month, and a grid draws its lines once it knows its size.
    if (kind === 'kanban' || kind === 'gallery' || kind === 'list') expect(page, kind).toMatch(/Plan it/)
    expect(page, kind).toMatch(new RegExp(`View ${at}`))
    expect(page, kind).not.toMatch(/needs a (field|date)/)
    expect(page, kind).not.toMatch(/Cost|\b77\b|Between us|Private title|Ann/)
    expect(page, kind).not.toMatch(/>(Add|Export|Import|Print|Write|Filter|Sort|Delete|Rename)[^<]*</)
  }
})
test('a shared chart can be read, and not set up or opened', async () => {
  const { edit, share } = await setUp()
  const charts: readonly (readonly [object, RegExp])[] = [
    [{ kind: 'number', measure: { how: 'count' } }, />2</],
    [{ kind: 'number', measure: { how: 'sum', field: 'Cost' }, target: 100 }, />77</],
    [{ kind: 'gauge', measure: { how: 'sum', field: 'Cost' }, target: 100 }, />77</],
    [{ kind: 'bars', by: 'Boss', measure: { how: 'count' } }, /Plan it/],
    [{ kind: 'columns', by: 'Stage', measure: { how: 'count' } }, /Open 1, Done 1/],
    [{ kind: 'pivot', by: 'Stage', split: 'Day', measure: { how: 'sum', field: 'Cost' } }, /77/],
    [{ kind: 'scatter', x: 'Day', y: 'Cost' }, /by Day/],
    [{ kind: 'sankey', by: 'Stage', split: 'Day', measure: { how: 'count' } }, /Open/],
  ]
  for (const [at, [chart, says]] of charts.entries()) {
    const name = `Chart ${at}`
    await edit({ edit: 'addView', table: 'Tasks', name, kind: 'chart', hidden: ['Cost'], chart })
    const page = show(createElement(ViewPage, { visited: await share(name) }))
    expect(page, name).toMatch(says)
    expect(page, name).not.toMatch(/Set up the chart|Set it up|[Ss]hows? the records|Between us|Private title/)
    expect(page, name).not.toMatch(/>(Fields|Add|Export|Import|Print|Write|Filter|Sort|Delete|Rename)[^<]*</)
  }
})
test('the panel of a record has nothing for visitors but what the view shows', async () => {
  const { edit, share } = await setUp()
  await edit({ edit: 'addView', table: 'Tasks', name: 'List', kind: 'list', hidden: ['Cost'] })
  const visited = await share('List'),
    view = visited.view(),
    [table] = Object.values(view.base.tables)
  const page = show(
    createElement(RecordPanel, {
      host: visited,
      act: () => false,
      view,
      opened: { table: table?.id ?? '', record: 'r_plan' },
      open: () => undefined,
      close: () => undefined,
    }),
  )
  expect(page).toMatch(/Plan it.*Mood/s)
  expect(page).not.toMatch(/Cost|77|Made by|Comment|Watch|AI|Between us/)
})
test('lanes of people and links are there for visitors too', async () => {
  const { edit, share } = await setUp()
  await edit({ edit: 'addView', table: 'Tasks', name: 'By boss', kind: 'kanban', group: 'Boss' })
  const page = show(createElement(SharedView, { host: await share('By boss') }))
  expect(page).toMatch(/aria-label="Plan it"/)
})
test('a shared view asks for its password, and offers CSV only if that was chosen', async () => {
  const { edit, share } = await setUp()
  await edit({ edit: 'addView', table: 'Tasks', name: 'List', kind: 'list' })
  const visited = await share('List', { password: 'open sesame', csv: true }),
    page = () => show(createElement(ViewPage, { visited }))
  expect(page()).toMatch(/needs a password/)
  expect(page()).not.toMatch(/Plan it|List/)
  await expect(visited.unlock('wrong one')).rejects.toThrow('The password is wrong')
  await visited.unlock('open sesame')
  expect(page()).toMatch(/Plan it/)
  expect(page()).toMatch(/href="\/api\/views\/[^"]+\/csv\?pass=[^"]+"/)
  expect(show(createElement(ViewPage, { visited: await share('List') }))).not.toMatch(/Download CSV/)
  await expect(VisitedView.open('not-a-link')).rejects.toThrow(/does not work/)
})
test('a shared view follows what changes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  closing.push(() => void vi.useRealTimers())
  vi.stubGlobal('document', { hidden: false })
  const { edit, share } = await setUp()
  await edit({ edit: 'addView', table: 'Tasks', name: 'List', kind: 'list' })
  const visited = await share('List')
  const { base } = visited.view()
  await vi.advanceTimersByTimeAsync(20_000)
  // Nothing changed, so the page has nothing to draw anew.
  expect(visited.view().base).toBe(base)
  await edit({ edit: 'addRecords', table: 'Tasks', records: [{ values: { Name: 'Check it' } }] })
  await vi.advanceTimersByTimeAsync(20_000)
  await vi.waitFor(() => expect(show(createElement(ViewPage, { visited }))).toMatch(/Check it/))
})
test('the dialogs for links and synced tables have a name for every control', () => {
  const host = new MemoryBase()
  host.edit([{ edit: 'addTable', id: 't_a', name: 'Stock', fields: [{ name: 'Name', kind: 'text' }] }])
  const table = host.view().base.tables['t_a'],
    view = Object.values(table?.views ?? {})[0]
  if (table === undefined || view === undefined) throw new Error('No table')
  const never = () => new Promise<never>(() => undefined),
    syncs = { list: never, bases: never, tables: never, add: never, change: never, update: never }
  const links = show(
    createElement(LinksDialog, {
      links: { list: never, add: never, change: never, remove: never },
      table,
      view,
      close: () => undefined,
    }),
  )
  expect(links).toMatch(/Password, if you want one/)
  expect(links).toMatch(/Make a link/)
  expect(links).toMatch(/download it as CSV/)
  const ofChart = show(
    createElement(LinksDialog, {
      links: { list: never, add: never, change: never, remove: never },
      table,
      view: { ...view, kind: 'chart', chart: { kind: 'number', measure: { how: 'count' } } },
      close: () => undefined,
    }),
  )
  expect(ofChart).toMatch(/can read those values too/)
  expect(ofChart).not.toMatch(/CSV/)
  const dialog = show(createElement(SyncDialog, { syncs, sendTo: [], close: () => undefined, added: () => undefined }))
  expect(dialog).toMatch(/Add a table from elsewhere/)
  const synced = { ...table, source: { kind: 'csv' as const, name: 'files.example.com' } }
  const bar = (mayEdit: boolean) => show(createElement(SyncBar, { act: () => true, syncs, table: synced, mayEdit }))
  expect(bar(true)).toMatch(/Filled from files\.example\.com.*Update now.*Stop/s)
  expect(bar(false)).not.toMatch(/Update now|Stop/)
})
