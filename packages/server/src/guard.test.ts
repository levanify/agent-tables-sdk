import type { RawEdit } from '@agent-tables/engine'
import { Hono } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
import { crew } from './crew.ts'
import { createTables } from './index.ts'
import { visitorOf } from './visitors.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})
type Answer = ReturnType<typeof JSON.parse>
let turn = 0

function start() {
  const team = crew(origin),
    { app, close } = createTables({ people: team.people, database: ':memory:', origin, proxies: 1 })
  closing.push(close)
  /** Somebody at a page, who comes from an address. */
  const visitor = (from: string, name: string) => {
    const who = team.join(name),
      { cookie } = who
    const send = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Answer }> => {
      const response = await app.request(path, {
        method,
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Forwarded-For': from },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, body: await response.json() }
    }
    return { send, who }
  }
  return { team, app, visitor }
}
async function shared() {
  const { team, app, visitor } = start(),
    ann = visitor('10.0.0.1', 'ann'),
    ben = visitor('10.0.0.2', 'ben')
  const base: string = (await ann.send('POST', '/api/bases', { title: 'Sales' })).body.id
  expect(await team.share(app, ann.who.cookie, base, ben.who, 'editor')).toBe(200)
  const read = async (who = ann): Promise<Answer> => (await who.send('GET', `/api/bases/${base}`)).body
  const change = async (...edits: readonly RawEdit[]) => {
    const sent = { changeId: `change-${++turn}`, session: `session-${turn}`, says: 'Test', edits }
    const { body } = await ann.send('POST', `/api/bases/${base}/changes`, {
      ...sent,
      baseRevision: (await read()).revision,
    })
    expect(body.message ?? '').toBe('')
  }
  return { app, ann, ben, base, read, change }
}

test('a large body is not taken in from somebody unknown', async () => {
  const { app, visitor } = start()
  const large = JSON.stringify({ title: 'x'.repeat(1024 * 1024) })
  for (const path of ['/api/bases/import', '/access/signout', '/v1/bases', '/mcp']) {
    let taken = 0
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        taken += 1024
        if (taken > large.length) stream.close()
        else stream.enqueue(new Uint8Array(1024).fill(32))
      },
    })
    const response = await app.request(path, {
      method: 'POST',
      headers: { Origin: origin, 'Transfer-Encoding': 'chunked', Authorization: 'Bearer atb_made_up' },
      body,
      duplex: 'half',
    } as RequestInit)
    expect(response.status).toBe(path === '/access/signout' ? 413 : 401)
    expect(taken).toBeLessThan(200 * 1024)
  }
  const ann = visitor('10.0.0.1', 'ann')
  expect((await ann.send('POST', '/api/bases', JSON.parse(large))).status).toBe(400)
})

test('the name of a hidden workflow stays hidden after it is renamed or deleted', async () => {
  const { ann, ben, read, change } = await shared()
  await change(
    { edit: 'addTable', name: 'Open', id: 't_open', fields: [{ name: 'Name', kind: 'text' }] },
    { edit: 'addTable', name: 'Pay', id: 't_pay', fields: [{ name: 'Name', kind: 'text' }] },
    {
      edit: 'addWorkflow',
      name: 'Zebra raise',
      table: 'Pay',
      when: 'added',
      steps: [{ kind: 'add', table: 'Open', values: { Name: 'Made' } }],
    },
  )
  const [flow] = Object.keys((await read()).base.workflows)
  await change(
    { edit: 'changeWorkflow', workflow: String(flow), on: true },
    { edit: 'setAccess', table: 'Pay', see: 'owner' },
  )
  await change({ edit: 'addRecords', table: 'Pay', records: [{ values: { Name: 'One' } }] })
  await vi.waitFor(async () => expect(JSON.stringify((await read()).base.tables.t_open.records)).toContain('Zebra'))
  await change({ edit: 'addRecords', table: 'Open', records: [{ values: { Name: 'By hand' } }] })
  const makers = async (who = ben) =>
    Object.values((await read(who)).base.tables.t_open.records as Record<string, { by: string }>).map(({ by }) => by)
  const [, annsId] = await makers(ann)
  expect(await makers()).toEqual(['A workflow', annsId])
  await change({ edit: 'changeWorkflow', workflow: String(flow), name: 'Other' })
  expect(await makers()).toEqual(['Somebody', annsId])
  await change({ edit: 'deleteWorkflow', workflow: String(flow) })
  expect(await makers()).toEqual(['Somebody', annsId])
  expect(await makers(ann)).toEqual(['Zebra raise', annsId])
})

test('a page hears nothing more once its person has signed out', async () => {
  const { app, ann, ben, base, change } = await shared()
  const response = await app.request(`/api/bases/${base}/live?after=0`, { headers: { Cookie: ben.who.cookie } })
  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  let heard = ''
  const done = (async () => {
    for (;;) {
      const { done: isDone, value } = await reader.read()
      if (isDone) return
      heard += new TextDecoder().decode(value)
    }
  })()
  await vi.waitFor(() => expect(heard).not.toBe(''))
  await app.request('/access/signout', { method: 'POST', headers: { Origin: origin, Cookie: ben.who.cookie } })
  await change({ edit: 'addTable', name: 'After', fields: [{ name: 'Name', kind: 'text' }] })
  await done
  expect(heard).not.toContain('After')
  expect((await ann.send('GET', '/api/me')).body.person.name).toBe('ann')
})

test('a visitor is the same one from every port', async () => {
  const app = new Hono().get('/', (c) => c.text(visitorOf(c, 1)))
  const who = async (from: string) => (await app.request('/', { headers: { 'X-Forwarded-For': from } })).text()
  expect(await who('1.2.3.4:5678')).toBe(await who('1.2.3.4'))
  expect(await who('[2001:db8:1:2::1]:443')).toBe(await who('2001:db8:1:2::9'))
  expect(await who('[2001:db8:1:3::1]:443')).not.toBe(await who('2001:db8:1:2::9'))
})
