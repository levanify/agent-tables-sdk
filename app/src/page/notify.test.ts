import { pretendPeople } from '@agent-access/client/testing'
import { filesIn, type InboxItem, isRefusal, type RawEdit } from '@agent-tables/engine'
import { type BaseHost, LiveBase, MemoryBase, Resource } from '@agent-tables/react'
import { createTables, peopleOf } from '@agent-tables/server'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { FilesFrom } from '../../../packages/react/src/cells/files.tsx'
import { keepFiles } from '../../../packages/react/src/cells/files-input.tsx'
import { actOn } from '../../../packages/react/src/cells/input.tsx'
import { RecordPanel } from '../../../packages/react/src/editor/record-panel.tsx'
import { Bell, hearInbox, Told } from './inbox.tsx'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const close of closing.splice(0)) close()
})
const png = Uint8Array.from('\x89PNG\r\n\x1A\n\0\0\0\rIHDR\0\0\0\x02\0\0\0\x03', (one) => one.charCodeAt(0))
const photo = (name = 'photo.png') => new File([png], name, { type: 'image/png' })
const start: readonly RawEdit[] = [
  { edit: 'addTable', id: 't_people', name: 'People', fields: [{ name: 'Name', kind: 'text' }] },
  { edit: 'addRecords', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada' } }] },
]
const panel = (host: BaseHost, view = host.view()): string => {
  const opened = { table: 't_people', record: 'r_ada' },
    parts = { host, view, opened, act: actOn(host), open: () => undefined, close: () => undefined }
  return renderToStaticMarkup(
    createElement(FilesFrom, { value: host.files }, createElement(RecordPanel, parts) as ReactNode),
  )
}

test('a comment shows its files, and its box takes some', async () => {
  const host = new MemoryBase()
  host.edit(start)
  const [file] = await keepFiles(host, [photo(), new File([], 'empty.txt')])
  if (file === undefined) throw new Error('Nothing was kept')
  expect(host.view().notices.map(({ message }) => message)).toEqual(['empty.txt is empty'])
  const no = host.edit([{ edit: 'addComment', table: 'People', record: 'r_ada', files: [file] }])
  expect(isRefusal(no)).toBe(false)
  const html = panel(host)
  expect(html).toMatch(/aria-label="Look at photo.png"><img [^>]*src="blob:/)
  expect(html).toContain('aria-label="Download photo.png"')
  expect(html).toContain('type="file"')
  expect(html).toContain('>Add files</button>')
  // A comment without text has no empty line, and nobody takes files out of one that was sent.
  expect(html).not.toMatch(/<p><\/p>|Remove photo/)
  await host.undo()
  expect(panel(host)).not.toContain('photo.png')
  // Without a server there is nobody to be told.
  expect(html).not.toContain('Watch')
})
test('a page on a server watches a record, and hears when there is something new', async () => {
  const people = pretendPeople(peopleOf(origin)),
    { cookie } = people.person('Ann', people.organization('Studio'))
  const { app, close } = createTables({ people, database: ':memory:', origin })
  closing.push(close)
  let hear: ((event: { data: string }) => void) | undefined
  const send = async (path: string, init: RequestInit = {}) => {
    const headers = { ...(init.headers as Record<string, string>), Cookie: cookie, Origin: origin }
    const response = await app.request(path, { ...init, headers })
    return response
  }
  vi.stubGlobal('fetch', send)
  vi.stubGlobal(
    'EventSource',
    class {
      set onmessage(listener: typeof hear) {
        hear = listener
      }
      close() {}
    },
  )
  vi.stubGlobal('location', { href: `${origin}/` })
  const post = (path: string, body: object) => send(path, { method: 'POST', body: JSON.stringify(body) })
  const { id } = (await (await post('/api/bases', { title: 'Sales' })).json()) as { id: string }
  const told = vi.fn(),
    base = await LiveBase.open(id, '', told)
  closing.push(base.close)
  base.edit(start, 'Start')
  await expect.poll(() => base.view().waiting).toBe(0)
  // Nothing can be watched until the server has said what is.
  expect(panel(base)).not.toContain('Watch:')
  hear?.({ data: JSON.stringify({ kind: 'watching', records: [] }) })
  expect(panel(base)).toMatch(/aria-label="Watch:[^>]*aria-pressed="false"/)
  await base.watch('t_people', 'r_ada', true)
  hear?.({ data: JSON.stringify({ kind: 'watching', records: ['t_people/r_ada'] }) })
  expect(panel(base)).toMatch(/aria-label="Watch:[^>]*aria-pressed="true"/)
  await expect(base.watch('t_people', 'r_nobody', true)).rejects.toThrow('There is no record r_nobody in People')
  expect(told).not.toHaveBeenCalled()
  hear?.({ data: JSON.stringify({ kind: 'inbox' }) })
  expect(told).toHaveBeenCalledOnce()

  const added = await base.files.add(photo())
  if (isRefusal(added)) throw new Error(added.message)
  base.edit([{ edit: 'addComment', table: 'People', record: 'r_ada', text: 'Look', files: [added] }], 'Comment')
  await expect.poll(() => base.view().waiting).toBe(0)
  expect(Object.values(base.view().base.comments).flatMap(({ files }) => filesIn(files))).toEqual([added])
})
test('the bell and its list say who, what, where and when', async () => {
  const bell = (me: string) => renderToStaticMarkup(createElement(Bell, { me }))
  expect(bell('u_ann')).toContain('aria-label="Notifications"')
  vi.stubGlobal('fetch', async () => Response.json({ unread: 120, items: [] }))
  hearInbox()
  await expect.poll(() => bell('u_ann')).toContain('aria-label="Notifications, 120 unread"')
  expect(bell('u_ann')).toContain('>99+</span>')
  // Whoever signs in next on this page does not see it.
  expect(bell('u_ben')).toContain('aria-label="Notifications"')
  const item: InboxItem = {
    ...{ id: 'i_1', kind: 'mention', at: '2026-01-05T10:00:00.000Z', read: false, who: ['Ben'], text: 'Look <b>here' },
    ...{ base: 'a_1', title: 'Sales', table: 't_1', tableName: 'People', record: 'r_1', recordName: 'Ada' },
    ...{ fields: [], more: 0 },
  }
  const list = (value: { unread: number; items: InboxItem[]; next?: number }) =>
    renderToStaticMarkup(
      createElement(Told, {
        told: { refresh: async () => undefined },
        value,
        error: undefined,
        close: () => undefined,
      }),
    )
  const html = list({ unread: 1, items: [item, { ...item, id: 'i_2', read: true }], next: 30 })
  expect(html).toContain('href="#a_1/t_1/r_1"')
  expect(html).toContain('Ben mentioned you on Ada')
  expect(html).toContain('Look &lt;b&gt;here')
  expect(html).toMatch(/Unread · People in Sales · .*2026/)
  expect(html.match(/Unread/g)).toHaveLength(1)
  expect(html).toContain('Show older')
  expect(html).toMatch(/<button[^>]*data-look="quiet">Mark all as read/)
  expect(list({ unread: 0, items: [] })).toMatch(/disabled=""[^>]*>Mark all as read/)
})
test('what is shown is read again every minute, and no longer than it is shown', async () => {
  vi.useFakeTimers()
  let reads = 0
  const resource = new Resource(async () => ++reads, 60_000),
    leave = resource.subscribe(() => undefined)
  await vi.advanceTimersByTimeAsync(125_000)
  expect([reads, resource.read().value]).toEqual([3, 3])
  leave()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(reads).toBe(3)
})
