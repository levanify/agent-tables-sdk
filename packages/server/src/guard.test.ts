import type { RawEdit } from '@agent-tables/engine'
import { Hono } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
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
  const { app, close } = createTables({ database: ':memory:', origin, proxies: 1 })
  closing.push(close)
  /** Somebody at a page, who comes from an address. */
  const visitor = (from: string) => {
    let cookie = ''
    const send = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Answer }> => {
      const response = await app.request(path, {
        method,
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Forwarded-For': from },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
      return { status: response.status, body: await response.json() }
    }
    const signUp = (name: string, invite?: string) =>
      send('POST', '/api/sign-up', { name, email: `${name}@example.com`, password: 'long enough 1', invite })
    const signIn = async (name: string, password: string) =>
      (await send('POST', '/api/sign-in', { email: `${name}@example.com`, password })).status
    return { send, signUp, signIn, cookie: () => cookie }
  }
  return { app, visitor }
}
async function shared() {
  const { app, visitor } = start(),
    ann = visitor('10.0.0.1'),
    ben = visitor('10.0.0.2')
  await ann.signUp('ann')
  const make = async (title: string): Promise<string> => (await ann.send('POST', '/api/bases', { title })).body.id
  const invite = async (base: string) => {
    const { body } = await ann.send('POST', `/api/bases/${base}/members`, { email: 'ben@example.com', role: 'editor' })
    return body.invite === undefined ? '' : (new URL(body.invite).searchParams.get('invite') ?? '')
  }
  const base = await make('Sales')
  const read = async (who = ann): Promise<Answer> => (await who.send('GET', `/api/bases/${base}`)).body
  const change = async (...edits: readonly RawEdit[]) => {
    const sent = { changeId: `change-${++turn}`, session: `session-${turn}`, says: 'Test', edits }
    const { body } = await ann.send('POST', `/api/bases/${base}/changes`, {
      ...sent,
      baseRevision: (await read()).revision,
    })
    expect(body.message ?? '').toBe('')
  }
  return { app, visitor, ann, ben, base, make, invite, read, change }
}

test('a large body is not taken in from somebody unknown', async () => {
  const { app, visitor } = start()
  const large = JSON.stringify({ title: 'x'.repeat(1024 * 1024) })
  for (const path of ['/api/bases/import', '/api/sign-in', '/v1/bases', '/mcp']) {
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
    expect(response.status).toBe(413)
    expect(taken).toBeLessThan(200 * 1024)
  }
  const ann = visitor('10.0.0.1')
  await ann.signUp('ann')
  expect((await ann.send('POST', '/api/bases', JSON.parse(large))).status).toBe(400)
})

test('an old invitation ends when somebody is let in or out in another way', async () => {
  const { ann, ben, base, make, invite } = await shared()
  const old = await invite(base)
  await ben.signUp('ben', await invite(await make('Other')))
  await invite(base)
  const mine = async () => (await ben.send('GET', `/api/bases/${base}`)).status
  expect(await mine()).toBe(200)
  const { members } = (await ann.send('GET', `/api/bases/${base}/members`)).body
  const { id } = members.find(({ name }: { name: string }) => name === 'ben')
  await ann.send('DELETE', `/api/bases/${base}/members/${id}`)
  expect(await mine()).toBe(404)
  expect((await ben.send('POST', '/api/invites/accept', { invite: old })).status).toBe(404)
  expect(await mine()).toBe(404)
})

test('wrong passwords stop whoever sends them, and not the owner of the account', async () => {
  const { visitor } = start()
  await visitor('10.0.0.1').signUp('ann')
  const eve = visitor('10.0.0.9')
  for (let at = 0; at < 10; at++) expect(await eve.signIn('ann', 'wrong')).toBe(403)
  expect(await eve.signIn('ann', 'long enough 1')).toBe(429)
  expect(await visitor('10.0.0.1').signIn('ann', 'long enough 1')).toBe(200)
})
test('one visitor cannot try many accounts or invitations', async () => {
  const { visitor } = start()
  await visitor('10.0.0.1').signUp('ann')
  const eve = visitor('10.0.0.9'),
    said = new Set<number>()
  for (let at = 0; at < 60; at++) said.add(await eve.signIn(`person${at}`, 'wrong'))
  expect(said).toContain(429)
  expect((await eve.signUp('eve', 'made up')).status).toBe(429)
})

test('the name of a hidden workflow stays hidden after it is renamed or deleted', async () => {
  const { ann, ben, base, invite, read, change } = await shared()
  await ben.signUp('ben', await invite(base))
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

test('a page hears nothing more soon after its person has signed out', async () => {
  const { app, ann, ben, base, invite, change } = await shared()
  await ben.signUp('ben', await invite(base))
  const response = await app.request(`/api/bases/${base}/live?after=0`, { headers: { Cookie: ben.cookie() } })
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
  await ben.send('POST', '/api/sign-out', {})
  const now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now + 21_000)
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
