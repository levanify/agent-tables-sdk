import { pretendPeople } from '@agent-access/client/testing'
import { filesIn, type HeldFile, isRefusal } from '@agent-tables/engine'
import { type BaseHost, LiveBase, MemoryBase } from '@agent-tables/react'
import { createTables, peopleOf } from '@agent-tables/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { FilesFrom, Viewer } from '../../../packages/react/src/cells/files.tsx'
import { addFiles, FilesField, type FilesPlace } from '../../../packages/react/src/cells/files-input.tsx'
import { actOn } from '../../../packages/react/src/cells/input.tsx'
import { Card } from '../../../packages/react/src/editor/views/card.tsx'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  for (const close of closing.splice(0)) close()
})
const png = Uint8Array.from('\x89PNG\r\n\x1A\n\0\0\0\rIHDR\0\0\0\x02\0\0\0\x03', (one) => one.charCodeAt(0))
const photo = () => new File([png], 'photo.png', { type: 'image/png' }),
  page = () => new File(['<script>alert(1)</script>'], 'page.html', { type: 'text/html' })

/** A page that is signed in to a server of its own, with an empty base. */
async function live(): Promise<LiveBase> {
  const people = pretendPeople(peopleOf(origin)),
    { cookie } = people.person('Ann', people.organization('Studio'))
  const limits = { file: 1_000, base: 10_000 },
    { app, close } = createTables({ people, database: ':memory:', origin, fileLimits: limits })
  closing.push(close)
  const send = async (path: string, init: RequestInit = {}) => {
    const headers = { ...(init.headers as Record<string, string>), Cookie: cookie, Origin: origin }
    const response = await app.request(path, { ...init, headers })
    return response
  }
  vi.stubGlobal('fetch', send)
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  )
  const post = (path: string, body: object) => send(path, { method: 'POST', body: JSON.stringify(body) })
  const { id } = (await (await post('/api/bases', { title: 'Sales' })).json()) as { id: string }
  const base = await LiveBase.open(id)
  closing.push(base.close)
  return base
}
/** The files field of a new record. */
function placeIn(host: BaseHost): FilesPlace {
  const act = actOn(host)
  const fields = [
    { name: 'Name', kind: 'text' },
    { id: 'f_files', name: 'Papers', kind: 'files' },
  ]
  act(
    [
      { edit: 'addTable', id: 't_people', name: 'People', fields },
      { edit: 'addView', id: 'v_faces', table: 'People', name: 'Faces', kind: 'gallery' },
      { edit: 'addRecords', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada' } }] },
    ],
    'Start',
  )
  return placeNow(host, act)
}
function placeNow(host: BaseHost, act = actOn(host)): FilesPlace {
  const table = host.view().base.tables['t_people'],
    row = table?.records['r_ada'],
    field = table?.fields['f_files']
  if (table === undefined || row === undefined || field === undefined) throw new Error('Nothing is there')
  return { host, act, table, row, field }
}
const papers = (host: BaseHost): readonly HeldFile[] => filesIn(placeNow(host).row.values['f_files'])
const shown = (host: BaseHost, element: ReturnType<typeof createElement>): string =>
  renderToStaticMarkup(createElement(FilesFrom, { value: host.files }, element))

test.each([
  ['with a server', live],
  ['without a server', async () => new MemoryBase()],
])('files are added to a record %s, shown, and taken back', async (_, open) => {
  const host = await open()
  const place = placeIn(host)
  await addFiles(place, [photo(), new File([], 'empty.txt'), page()])
  await expect.poll(() => host.view().waiting).toBe(0)
  const [first, second] = papers(host)
  expect(first).toMatchObject({ name: 'photo.png', type: 'image/png', size: 24, width: 2, height: 3 })
  expect(second).toMatchObject({ name: 'page.html', type: 'application/octet-stream' })
  // The one that was refused says why, and does not hold up the others.
  expect(host.view().notices.map(({ message }) => message)).toEqual(['empty.txt is empty'])
  // More files go after those that are there by then.
  await addFiles(place, [photo()])
  expect(papers(host)).toHaveLength(3)

  const field = shown(host, createElement(FilesField, { ...placeNow(host), mayEdit: true }))
  for (const label of ['Look at photo.png', 'Name of page.html', 'Move page.html up', 'Remove photo.png', 'Add files'])
    expect(field).toContain(`aria-label="${label}"`)
  expect(field.match(/<img /g)).toHaveLength(2)
  const reading = shown(host, createElement(FilesField, { ...placeNow(host), mayEdit: false }))
  expect(reading).toContain('aria-label="Download photo.png"')
  expect(reading).not.toMatch(/<input|Remove|Move/)

  const view = placeNow(host).table.views['v_faces']
  if (view === undefined || second === undefined) throw new Error('Nothing is there')
  const card = { base: host.view().base, ...placeNow(host), view, mayDrag: false, open: () => undefined }
  expect(shown(host, createElement(Card, card))).toMatch(/class="at-cover"><img /)
  const viewer = createElement(Viewer, { files: papers(host), start: second.id, close: () => undefined })
  expect(shown(host, viewer)).toContain('2 of 3')
  expect(shown(host, viewer)).not.toContain('<img')

  await host.undo()
  expect(papers(host)).toHaveLength(2)
  await host.undo()
  expect(papers(host)).toHaveLength(0)
  await host.redo()
  expect(papers(host)).toEqual([first, second])
})
test('a page says what is too large before it sends it', async () => {
  const host = await live(),
    sent = vi.fn()
  vi.stubGlobal('fetch', sent)
  const added = await host.files.add(new File(['x'.repeat(1_001)], 'big.txt'))
  expect(isRefusal(added) && added.message).toBe('big.txt is larger than 1 KB')
  expect(sent).not.toHaveBeenCalled()
})
test('without a server, what is no picture cannot run at its address either', async () => {
  const host = new MemoryBase()
  const typeOf = async (file: File) => {
    const added = await host.files.add(file)
    if (isRefusal(added)) throw new Error(added.message)
    return (await fetch(host.files.address(added) ?? '')).headers.get('Content-Type')
  }
  expect(await typeOf(page())).toBe('application/octet-stream')
  expect(await typeOf(photo())).toBe('image/png')
})
test('a file whose content is elsewhere still shows by name', () => {
  const file: HeldFile = { id: 'x_1', name: 'old.png', type: 'image/png', size: 1 }
  const viewer = createElement(Viewer, { files: [file], start: 'x_1', close: () => undefined })
  expect(shown(new MemoryBase(), viewer)).toContain('This file is not here')
})
