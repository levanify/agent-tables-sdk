import {
  type Base,
  canWrite,
  emptyBase,
  type Field,
  fieldsOf,
  idsFrom,
  isLimited,
  isRefusal,
  limitedRequest,
  type RawEdit,
  recordsOf,
  request,
  seenBy,
  type Table,
} from '@agent-tables/engine'
import { BaseEditor, type BaseHost, type BaseView, LiveBase } from '@agent-tables/react'
import { createTables } from '@agent-tables/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { Access } from '../../../packages/react/src/editor/dialogs/access.tsx'
import { startValues } from '../../../packages/react/src/editor/fields.ts'
import { pasteEdits } from '../../../packages/react/src/editor/views/clipboard.ts'
import { fillEdits } from '../../../packages/react/src/editor/views/fill.ts'

const said = vi.hoisted(() => ({ done: (): void => undefined }))
vi.mock('../../../packages/react/src/controls/dialog.tsx', async (load) => {
  const real = await load<typeof import('../../../packages/react/src/controls/dialog.tsx')>()
  return {
    ...real,
    // The button that saves needs a browser, so what it does is kept here.
    Dialog: (props: Parameters<typeof real.Dialog>[0]) => {
      said.done = props.done ?? said.done
      return real.Dialog(props)
    },
  }
})

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
  vi.unstubAllGlobals()
})
type Role = BaseView['role']
const context = { id: idsFrom('access'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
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
      { id: 'f_day', name: 'Day', kind: 'date' },
      { id: 'f_pay', name: 'Pay', kind: 'number' },
      { id: 'f_note', name: 'Note', kind: 'text' },
      { id: 'f_who', name: 'Who', kind: 'person' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Jobs',
    records: [
      { id: 'r_1', values: { Name: 'Roof', Stage: 'New', Day: '2026-01-10', Pay: 7, Note: 'a' } },
      { id: 'r_2', values: { Name: 'Door', Stage: 'Done', Day: '2026-01-11', Pay: 9, Note: 'b' } },
    ],
  },
)
/** Everybody sees everything here, and only owners change the stage and the day. */
const ruled = made(open, {
  edit: 'setAccess',
  table: 'Jobs',
  fields: { Stage: { change: 'owner' }, Day: { change: 'owner' }, Pay: { see: 'editor' } },
})
const jobs = (base: Base): Table => base.tables.t_jobs as Table

function hostFor(whole: Base, role: Role): BaseHost {
  const view: BaseView = {
    id: 'a_1',
    title: 'Base',
    base: seenBy(whole, 'u_ben', role),
    revision: 1,
    role,
    limited: isLimited(whole, role),
    me: { id: 'u_ben', name: 'Ben' },
    people: [],
    waiting: 0,
    connected: true,
    closed: undefined,
    canUndo: false,
    canRedo: false,
    notices: [],
  }
  const nothing = async () => undefined
  return {
    subscribe: () => () => undefined,
    view: () => view,
    edit: () => undefined,
    loadPeople: nothing,
    undo: nothing,
    redo: nothing,
    say: () => undefined,
    forget: () => undefined,
    trash: async () => ({ items: [], count: 0 }),
    bringBack: async () => [],
  }
}
const pageFor = (base: Base, role: Role, record?: string): string =>
  renderToStaticMarkup(
    createElement(BaseEditor, {
      host: hostFor(base, role),
      start: record === undefined ? undefined : { table: 't_jobs', record },
    }),
  )
/** The same base with only this view of its table. */
const withView = (base: Base, view: object): Base => {
  const [old] = Object.values(jobs(base).views)
  return made(
    base,
    { edit: 'addView', table: 'Jobs', name: 'Mine', ...view },
    { edit: 'deleteView', table: 'Jobs', view: old?.id },
  )
}

const building = [
  'Add a table',
  'Add a dashboard',
  'Add a field',
  'Menu of Jobs',
  'Menu of Name',
  'Menu of All records',
  'Trash',
  'Settings of this base',
]
test('who may not change everything gets no way to build, and still changes records', () => {
  const free = pageFor(open, 'editor'),
    limited = pageFor(ruled, 'editor')
  for (const one of building) {
    expect(free).toContain(one)
    expect(limited).not.toContain(one)
  }
  expect(free).toContain('Add view')
  expect(limited).toContain('Add a view only for you')
  expect(limited).toContain('Add a record')
  for (const one of building) expect(pageFor(ruled, 'owner')).toContain(one)
})

test('only owners see a lock on the fields that are not for everyone', () => {
  const page = pageFor(ruled, 'owner')
  expect(page).toContain('aria-label="Who changes it: only owners"')
  expect(page).toContain('aria-label="Who sees it: who can edit or owns it"')
  expect(page.match(/at-field-lock/g)).toHaveLength(3)
  expect(pageFor(ruled, 'editor')).not.toContain('at-field-lock')
  expect(pageFor(open, 'owner')).not.toContain('at-field-lock')
})

test('cells and the panel of a record are read-only only where the rules say so', () => {
  const closed = (page: string) => page.match(/aria-readonly="true"/g)?.length ?? 0
  expect(closed(pageFor(open, 'editor'))).toBe(0)
  // Stage and Day of two records.
  expect(closed(pageFor(ruled, 'editor'))).toBe(4)
  expect(closed(pageFor(ruled, 'owner'))).toBe(0)
  const free = pageFor(open, 'editor', 'r_1'),
    limited = pageFor(ruled, 'editor', 'r_1')
  expect(free).toContain('aria-label="Change Stage"')
  expect(free).toMatch(/type="date"[^>]*aria-label="Day"|aria-label="Day"[^>]*type="date"/)
  expect(limited).not.toContain('aria-label="Change Stage"')
  expect(limited).not.toMatch(/type="date"/)
  expect(limited).toMatch(/<input[^>]*aria-label="Note"/)
})

test.each([
  ['kanban', { kind: 'kanban', group: 'Stage' }, 'draggable="true"'],
  ['calendar', { kind: 'calendar', start: 'Day' }, 'Add on '],
  ['timeline', { kind: 'timeline', start: 'Day' }, 'Add a record'],
  ['gantt', { kind: 'gantt', start: 'Day' }, 'Add a record'],
])('a %s moves nothing when its field is not theirs to change', (_kind, view, sign) => {
  expect(pageFor(withView(open, view), 'editor')).toContain(sign)
  expect(pageFor(withView(ruled, view), 'editor')).not.toContain(sign)
  expect(pageFor(withView(ruled, view), 'owner')).toContain(sign)
})

describe('many cells at once', () => {
  const seen = seenBy(ruled, 'u_ben', 'editor'),
    table = jobs(seen),
    mayWrite = (of: Table, field: Field) => canWrite(seen, of, field, 'editor'),
    [first, second] = recordsOf(table)
  const isTaken = (edits: readonly RawEdit[]) =>
    !isRefusal(limitedRequest({ seen, whole: ruled }, edits, { ...context, by: 'u_ben', isOwner: false }, 'editor'))
  if (first === undefined || second === undefined) throw new Error('No records')
  const fields = fieldsOf(table).filter(({ kind }) => kind !== 'person')
  const written = (edits: readonly RawEdit[]) =>
    edits.flatMap((edit) => (edit.records as { values: object }[]).map(({ values }) => Object.keys(values)))
  test('filling skips what they may not change', () => {
    const edits = fillEdits(seen, table, { rows: [first], fields }, { rows: [second], fields: [] }, false, mayWrite)
    expect(written(edits)).toEqual([['f_name', 'f_pay', 'f_note']])
    expect(isTaken(edits)).toBe(true)
  })
  test('so does pasting, and each value stays in its own column', () => {
    const edits = pasteEdits(
      table,
      'Wall\tDone\t2026-02-02\t5\tc\nGate\tDone\t2026-02-03\t6\td',
      [first],
      fields,
      { rows: 1, fields: 1 },
      {},
      mayWrite,
    )
    expect(edits.map(({ records }) => (records as { values: object }[])[0]?.values)).toEqual([
      { f_name: 'Wall', f_pay: '5', f_note: 'c' },
      { f_name: 'Gate', f_pay: '6', f_note: 'd' },
    ])
    expect(isTaken(edits)).toBe(true)
  })
  test('a new record in a filtered view leaves such a field blank, so that it can be added', () => {
    const filter = {
      match: 'all',
      rules: [
        { field: 'Stage', test: 'is', value: 'New' },
        { field: 'Note', test: 'is', value: 'x' },
      ],
    }
    const base = seenBy(withView(ruled, { kind: 'grid', filter }), 'u_ben', 'editor'),
      [view] = Object.values(jobs(base).views)
    if (view === undefined) throw new Error('No view')
    expect(startValues(jobs(base), view, base, mayWrite)).toEqual({ f_note: 'x' })
  })
})

test('the dialog shows the rules, and saving it as it is changes nothing', () => {
  const base = made(ruled, {
      edit: 'setAccess',
      table: 'Jobs',
      see: 'commenter',
      records: { below: 'owner', by: ['Who'] },
    }),
    asked: RawEdit[] = []
  const page = renderToStaticMarkup(
    createElement(Access, {
      table: jobs(base),
      close: () => undefined,
      act: (edits) => {
        asked.push(...edits)
        return true
      },
    }),
  )
  expect(page).toContain('Who can see Jobs')
  expect(page).toContain('<option value="commenter" selected="">Who can comment, edit or owns it</option>')
  expect(page).toContain('<option value="owner" selected="">Everyone but owners sees only their own</option>')
  expect(page).toMatch(/<input type="checkbox"\/?>They made it/)
  expect(page).toMatch(/<input type="checkbox" checked=""\/?>They are in Who/)
  // The name of a record is there for everybody who sees the table.
  expect(page).not.toContain('Who sees Name')
  said.done()
  expect(asked).toHaveLength(1)
  const again = request(base, asked, context, 'owner')
  expect(isRefusal(again) ? again.refused : jobs(again.base).access).toBe('no_change')
  const wide = request(open, asked, context, 'owner')
  expect(isRefusal(wide) ? wide.message : jobs(wide.base).access).toEqual({
    see: 'commenter',
    records: { below: 'owner', by: ['f_who'] },
  })
})

/** A server with pages of several people. Each page calls the server by the name of its person. */
function pages() {
  const origin = 'http://localhost:4500',
    { app, close } = createTables({ database: ':memory:', origin }),
    cookies = new Map<string, string>()
  closing.push(close)
  const send = async (address: string, init: RequestInit = {}) => {
    const { hostname, pathname, search } = new URL(address),
      headers = { ...(init.headers as Record<string, string>), Cookie: cookies.get(hostname) ?? '', Origin: origin }
    const response = await app.request(`${pathname}${search}`, { ...init, headers })
    cookies.set(hostname, response.headers.get('Set-Cookie')?.split(';')[0] ?? cookies.get(hostname) ?? '')
    return response
  }
  vi.stubGlobal('fetch', send)
  vi.stubGlobal(
    'EventSource',
    class {
      static readonly CLOSED = 2
      readonly readyState = 1
      readonly #stop = new AbortController()
      onmessage: ((event: { data: string }) => void) | undefined
      constructor(address: string) {
        void this.#read(address).catch(() => undefined)
      }
      async #read(address: string) {
        const { body } = await send(address, { signal: this.#stop.signal }),
          words = new TextDecoder()
        let rest = ''
        for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
          const events = `${rest}${words.decode(part, { stream: true })}`.split('\n\n')
          rest = events.pop() ?? ''
          for (const event of events) {
            const data = /^data: (.*)$/m.exec(event)?.[1]
            if (data !== undefined) this.onmessage?.({ data })
          }
        }
      }
      close() {
        this.#stop.abort()
      }
    },
  )
  const post = async (who: string, path: string, body: object) =>
    (await send(`http://${who}${path}`, { method: 'POST', body: JSON.stringify(body) })).json()
  const page = async (who: string, base: string) => {
    const live = await LiveBase.open(base, `http://${who}`)
    closing.push(live.close)
    return live
  }
  return { post, page }
}
test('a page that is open follows the rules at once, and keeps an edit that is on its way', async () => {
  const { post, page } = pages(),
    person = (name: string) => ({ name, email: `${name}@example.com`, password: 'long enough 1' })
  await post('ann', '/api/sign-up', person('ann'))
  const { id } = await post('ann', '/api/bases', { title: 'Work' }),
    { invite } = await post('ann', `/api/bases/${id}/members`, { email: 'ben@example.com', role: 'editor' })
  await post('ben', '/api/sign-up', { ...person('ben'), invite: new URL(invite).searchParams.get('invite') })
  const ann = await page('ann', id)
  const change = async (edit: RawEdit) => {
    expect(ann.edit([edit], 'Change')?.message).toBeUndefined()
    await vi.waitFor(() => expect(ann.view().waiting).toBe(0))
  }
  await change({
    edit: 'addTable',
    id: 't_jobs',
    name: 'Jobs',
    fields: ['Name', 'Pay', 'Note'].map((name) => ({ id: `f_${name.toLowerCase()}`, name, kind: 'text' })),
  })
  await change({ edit: 'addRecords', table: 'Jobs', records: [{ id: 'r_1', values: { Name: 'Roof', Pay: '7' } }] })
  const ben = await page('ben', id),
    row = (of: LiveBase, record: string) => jobs(of.view().base).records[record]?.values
  expect([ben.view().limited, row(ben, 'r_1')]).toEqual([false, { f_name: 'Roof', f_pay: '7' }])

  // Ben writes while the rule is on its way to him.
  const ruling = change({ edit: 'setAccess', table: 'Jobs', fields: { Pay: { see: 'owner' } } })
  ben.edit([{ edit: 'setValues', table: 'Jobs', records: [{ id: 'r_1', values: { Note: 'mine' } }] }], 'Note')
  await ruling
  await vi.waitFor(() => expect([ben.view().limited, ben.view().waiting]).toEqual([true, 0]))
  expect(jobs(ben.view().base).fields.f_pay).toBeUndefined()
  expect(row(ben, 'r_1')).toEqual({ f_name: 'Roof', f_note: 'mine' })
  await vi.waitFor(() => expect(row(ann, 'r_1')).toEqual({ f_name: 'Roof', f_pay: '7', f_note: 'mine' }))

  await change({ edit: 'addRecords', table: 'Jobs', records: [{ id: 'r_2', values: { Name: 'Door', Pay: '9' } }] })
  await vi.waitFor(() => expect(row(ben, 'r_2')).toEqual({ f_name: 'Door' }))
  await change({ edit: 'setAccess', table: 'Jobs', fields: { Pay: null } })
  await vi.waitFor(() => expect(row(ben, 'r_2')).toEqual({ f_name: 'Door', f_pay: '9' }))
  expect(ben.view().limited).toBe(false)
  expect(ben.view().notices).toEqual([])
})
