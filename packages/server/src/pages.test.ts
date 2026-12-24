import { type Base, describeBase, type RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test } from 'vitest'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
/** A base with a page, an owner and a viewer, and an agent of the owner. */
async function setUp() {
  const tables = createTables({ database: ':memory:', origin })
  closing.push(() => tables.close())
  const cookies: Record<string, string> = {}
  const send = async (who: string, method: string, path: string, body?: unknown, key?: string) => {
    const response = await tables.app.request(path, {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(key === undefined ? { Cookie: cookies[who] ?? '' } : { Authorization: `Bearer ${key}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    cookies[who] = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookies[who] ?? ''
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }
  const signUp = (name: string, invite?: string) =>
    send(name, 'POST', '/api/sign-up', { name, email: `${name}@example.com`, password: 'long enough 1', invite })
  await signUp('ann')
  const id = String((await send('ann', 'POST', '/api/bases', { title: 'Sales' })).body.id)
  const invited = await send('ann', 'POST', `/api/bases/${id}/members`, { email: 'vic@example.com', role: 'viewer' })
  await signUp('vic', new URL(String(invited.body.invite)).searchParams.get('invite') ?? '')
  const key = String((await send('ann', 'POST', '/api/keys', { name: 'Claude', edits: true })).body.key)
  const agent = async (edits: readonly RawEdit[]) => {
    const { revision } = (await send('ann', 'GET', `/api/bases/${id}`)).body
    return send('', 'POST', `/v1/bases/${id}/edits`, { revision, says: 'Build', edits }, key)
  }
  return {
    id,
    send,
    agent,
    read: async () => (await send('', 'GET', `/v1/bases/${id}`, undefined, key)).body,
    base: async () => (await send('ann', 'GET', `/api/bases/${id}`)).body.base as Base,
    press: (who: string, workflow: string, records: readonly string[]) =>
      send(who, 'POST', `/api/bases/${id}/press`, { workflow, records }),
  }
}
const edits: readonly RawEdit[] = [
  {
    edit: 'addTable',
    name: 'People',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Stage', kind: 'choice', options: ['Lead', 'Customer'] },
    ],
  },
  { edit: 'addTable', name: 'Reports', fields: [{ name: 'Name', kind: 'text' }] },
  { edit: 'addRecords', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada', Stage: 'Lead' } }] },
  {
    edit: 'addWorkflow',
    id: 'w_report',
    name: 'Report',
    table: 'Reports',
    when: 'pressed',
    steps: [{ kind: 'add', table: 'Reports', values: { Name: 'Weekly' } }],
  },
  {
    edit: 'addWorkflow',
    id: 'w_win',
    name: 'Win',
    table: 'People',
    when: 'pressed',
    steps: [{ kind: 'set', values: { Stage: 'Customer' } }],
  },
  {
    edit: 'addDashboard',
    id: 'd_desk',
    name: 'Desk',
    icon: 'people',
    widgets: [
      { id: 'g_people', title: 'People', kind: 'review', table: 'People' },
      { title: 'Report', kind: 'button', does: { kind: 'run', workflow: 'Report' } },
      { title: 'Win', kind: 'button', does: { kind: 'run', workflow: 'Win' }, follows: { widget: 'g_people' } },
    ],
  },
  { edit: 'setApp', name: 'Sales desk', opens: true },
]

test('an agent builds an app over the API and reads it back', async () => {
  const { agent, read, base } = await setUp()
  expect((await agent(edits)).status).toBe(200)
  const said = describeBase(await base())
  expect((await read()).dashboards).toEqual(said.dashboards)
  expect(await read()).toMatchObject({ app: { name: 'Sales desk', opens: true } })
})
test('a workflow that is about no record runs once for the page, and any other needs one', async () => {
  const { agent, press, base } = await setUp()
  await agent(edits)
  expect((await press('ann', 'w_report', [])).status).toBe(200)
  const names = Object.values((await base()).tables).map(({ name, records }) => [name, Object.keys(records).length])
  expect(names).toEqual([
    ['People', 1],
    ['Reports', 1],
  ])
  expect((await press('ann', 'w_win', [])).body.message).toBe('Choose at least one record')
  expect((await press('ann', 'w_win', ['r_ada'])).status).toBe(200)
})
test('the server refuses what a page offers to somebody who may not edit', async () => {
  const { id, agent, press, send } = await setUp()
  await agent(edits)
  expect((await press('vic', 'w_report', [])).status).toBe(403)
  const { revision } = (await send('vic', 'GET', `/api/bases/${id}`)).body
  const change = (edit: RawEdit) =>
    send('vic', 'POST', `/api/bases/${id}/changes`, {
      changeId: 'change-vic-1',
      baseRevision: revision,
      session: 'session-1',
      says: 'Test',
      edits: [edit],
    })
  expect((await change({ edit: 'setApp', opens: false })).status).toBe(403)
  expect((await change({ edit: 'deleteDashboard', dashboard: 'Desk' })).status).toBe(403)
})
