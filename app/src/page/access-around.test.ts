import {
  type Base,
  emptyBase,
  idsFrom,
  isLimited,
  isRefusal,
  type RawEdit,
  type Role,
  request,
  seenBy,
} from '@agent-tables/engine'
import {
  BaseApp,
  BaseEditor,
  type BaseHost,
  type Extension,
  type ExtensionProps,
  MemoryBase,
} from '@agent-tables/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { type AiHome, aiNow } from '../../../packages/react/src/ai-host.ts'
import { Resource } from '../../../packages/react/src/resource.ts'

const context = { id: idsFrom('around'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const done = request(base, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const open = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_jobs',
    name: 'Jobs',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['New', 'Done'] },
      { id: 'f_where', name: 'Where', kind: 'location' },
      { id: 'f_signed', name: 'Signed', kind: 'signature' },
      { id: 'f_code', name: 'Code', kind: 'barcode', code: 'qr' },
      { id: 'f_cost', name: 'Cost', kind: 'number' },
    ],
  },
  {
    edit: 'addField',
    table: 'Jobs',
    field: { id: 'f_sum', name: 'Sum', kind: 'text', ai: { prompt: 'Sum up {Name}', when: 'hand' } },
  },
  {
    edit: 'addRecords',
    table: 'Jobs',
    records: [{ id: 'r_1', values: { Name: 'Roof', Stage: 'New', Where: '1.28, 103.86', Cost: 771 } }],
  },
  { edit: 'addView', id: 'v_map', table: 'Jobs', name: 'Map', kind: 'map' },
  { edit: 'deleteView', table: 'Jobs', view: 'All records' },
)
const pages: readonly RawEdit[] = [
  {
    edit: 'addDashboard',
    id: 'd_desk',
    name: 'Desk',
    widgets: [
      {
        title: 'Go through',
        kind: 'review',
        table: 'Jobs',
        fields: ['Name', { field: 'Stage', edits: true }, { field: 'Cost', edits: true }],
        buttons: [{ label: 'Finish', values: { Stage: 'Done' } }],
      },
      { title: 'One more', kind: 'button', does: { kind: 'add', table: 'Jobs', values: { Stage: 'New' } } },
      { title: 'New job', kind: 'form', table: 'Jobs', fields: ['Name', 'Stage'] },
      { title: 'Costs', kind: 'number', table: 'Jobs', measure: { how: 'sum', field: 'Cost' } },
    ],
  },
]
const locked = (...fields: readonly string[]): RawEdit => ({
  edit: 'setAccess',
  table: 'Jobs',
  fields: {
    ...Object.fromEntries(fields.map((name) => [name, { change: 'owner' }])),
    Cost: { see: 'owner' },
  },
})

function hostOf(whole: Base, role: Role, more: object = {}): BaseHost {
  const own = new MemoryBase({ base: seenBy(whole, 'u_ben', role) }),
    view = { ...own.view(), role, limited: isLimited(whole, role) }
  return Object.assign(Object.create(null), own, { view: () => view, ...more }) as BaseHost
}
const show = (element: ReactNode): string => renderToStaticMarkup(element)
const editorOf = (whole: Base, role: Role, record?: string, more: object = {}, extensions: readonly Extension[] = []) =>
  show(
    createElement(BaseEditor, {
      host: hostOf(whole, role, more),
      extensions,
      start: record === undefined ? undefined : { table: 't_jobs', record },
    }),
  )
const appOf = (whole: Base, role: Role) =>
  show(createElement(BaseApp, { host: hostOf(whole, role), page: undefined, goTo: () => undefined }))

test('a map moves and adds no pins where the place is locked', () => {
  const sign = 'Add in the middle'
  expect(editorOf(made(open, locked()), 'editor')).toContain(sign)
  expect(editorOf(made(open, locked('Where')), 'editor')).not.toContain(sign)
  expect(editorOf(made(open, locked('Where')), 'editor')).not.toContain('moves this pin')
  expect(editorOf(made(open, locked('Where')), 'editor')).toContain('data-pin="r_1"')
  expect(editorOf(made(open, locked('Where')), 'owner')).toContain(sign)
})

test('the panel of a record offers no signing, scanning or AI for a locked field', async () => {
  const now = new Resource(async () =>
      aiNow.parse({
        isOn: true,
        usedToday: 0,
        mostADay: 10,
        fields: [{ table: 't_jobs', field: 'f_sum', waiting: ['r_1'], problems: [] }],
      }),
    ),
    ai: AiHome = { now, run: async () => undefined, stop: async () => undefined }
  await now.refresh()
  const free = editorOf(made(open, locked()), 'editor', 'r_1', { ai }),
    closed = editorOf(made(open, locked('Signed', 'Code', 'Sum')), 'editor', 'r_1', { ai })
  for (const sign of ['Scan Code', 'Do not wait']) {
    expect(free).toContain(sign)
    expect(closed).not.toContain(sign)
  }
  expect(closed).toContain('Waiting for AI')
  expect(free.match(/Sign|type your name/g)?.length ?? 0).toBeGreaterThan(
    closed.match(/Sign|type your name/g)?.length ?? 0,
  )
  expect(closed).not.toMatch(/Cost|771/)
})

test('a page says what somebody cannot do on it, in the base and in the app', () => {
  const free = made(open, ...pages, locked()),
    ruled = made(open, ...pages, locked('Stage'))
  const off = (page: string) => page.match(/disabled=""/g)?.length ?? 0
  const [app, closed] = [appOf(free, 'editor'), appOf(ruled, 'editor')]
  expect(closed).toContain('You cannot change Stage, which this sets.')
  expect(app).not.toContain('You cannot change')
  expect(off(closed)).toBeGreaterThan(off(app))
  expect(app).toContain('aria-label="Change Stage"')
  expect(closed).not.toContain('aria-label="Change Stage"')
  // What the form cannot write it does not ask, and the rest of it works.
  expect(closed).toMatch(/One more[\s\S]*New job/)
  for (const page of [app, closed]) expect(page).not.toMatch(/Cost|771/)
  expect(appOf(ruled, 'owner')).toMatch(/Costs[\s\S]*771/)
  expect(appOf(ruled, 'owner')).not.toContain('You cannot change')
})

test('extensions get the base as the person sees it, and know what is locked', () => {
  const got: ExtensionProps[] = []
  const extension: Extension = {
    id: 'spy',
    name: 'Spy',
    recordPanel: (props) => {
      got.push(props)
      return createElement('p', null, 'Spied')
    },
  }
  expect(editorOf(made(open, locked('Stage')), 'editor', 'r_1', {}, [extension])).toContain('Spied')
  const [props] = got,
    table = props?.base.tables['t_jobs']
  if (props === undefined || table === undefined) throw new Error('It got nothing')
  expect(JSON.stringify(props.base)).not.toMatch(/Cost|771/)
  expect(JSON.stringify([props.table, props.rows, props.chosen])).not.toMatch(/Cost|771/)
  expect(props.mayBuild).toBe(false)
  const may = Object.values(table.fields).map((field) => [field.name, props.mayWrite(table, field)])
  expect(Object.fromEntries(may)).toMatchObject({ Name: true, Stage: false })
})
