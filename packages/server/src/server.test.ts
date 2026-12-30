import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Pretender } from '@agent-access/client/testing'
import type { LiveEvent, RawEdit } from '@agent-tables/engine'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, expect, test } from 'vitest'
import { crew } from './crew.ts'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
function start(database = ':memory:', sendTo: readonly string[] = [], team = crew(origin)) {
  const tables = createTables({ people: team.people, database, origin, sendTo })
  closing.push(tables.close)
  return { app: tables.app, team }
}
type App = ReturnType<typeof start>['app']
/** What the server says is whatever it is, and the tests look at it. */
type Answer = ReturnType<typeof JSON.parse>
type Reply = { readonly status: number; readonly body: Answer }
let turn = 0

class Browser {
  readonly #app: App
  readonly #session = `session-${++turn}`
  readonly who: Pretender | undefined
  constructor(app: App, who?: Pretender) {
    this.#app = app
    this.who = who
  }
  async send(method: string, path: string, body?: unknown, from = origin): Promise<Reply> {
    const response = await this.#app.request(path, {
      method,
      headers: { Cookie: this.who?.cookie ?? '', Origin: from, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }
  edit(base: string, baseRevision: number, ...edits: readonly RawEdit[]): Promise<Reply> {
    const sent = { changeId: `change-${++turn}`, baseRevision, session: this.#session, says: 'Test', edits }
    return this.send('POST', `/api/bases/${base}/changes`, sent)
  }
  undo(base: string, undoes: string): Promise<Reply> {
    return this.send('POST', `/api/bases/${base}/undo`, {
      changeId: `undoing-${++turn}`,
      session: this.#session,
      undoes,
    })
  }
  async live(base: string, after = 0) {
    const stop = new AbortController()
    const response = await this.#app.request(`/api/bases/${base}/live?after=${after}`, {
      headers: { Cookie: this.who?.cookie ?? '' },
      signal: stop.signal,
    })
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    closing.push(() => {
      stop.abort()
      void reader.cancel().catch(() => undefined)
    })
    let rest = ''
    return async (kind: LiveEvent['kind']): Promise<Answer> => {
      for (;;) {
        const at = rest.indexOf('\n\n')
        if (at < 0) {
          const { value, done } = await reader.read()
          if (done) throw new Error('The line ended')
          rest += new TextDecoder().decode(value)
          continue
        }
        const data = /^data: (.*)$/m.exec(rest.slice(0, at))?.[1]
        rest = rest.slice(at + 2)
        const event = data === undefined ? undefined : (JSON.parse(data) as LiveEvent)
        if (event?.kind === kind) return event
      }
    }
  }
}
const people: RawEdit = {
  edit: 'addTable',
  id: 't_people',
  name: 'People',
  fields: [
    { id: 'f_name', name: 'Name', kind: 'text' },
    { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Customer'] },
    { id: 'f_deal', name: 'Deal', kind: 'number' },
  ],
}
const add = (id: string, values: object): RawEdit => ({
  edit: 'addRecords',
  table: 'People',
  records: [{ id, values }],
})
const set = (id: string, values: object): RawEdit => ({ edit: 'setValues', table: 'People', records: [{ id, values }] })

/** Ann owns a base with one record, and has given Ben a role in it. */
async function shared(role = 'editor', sendTo: readonly string[] = []) {
  const { app, team } = start(':memory:', sendTo)
  const them = team.join('ben'),
    ann = new Browser(app, team.join('ann')),
    ben = new Browser(app, them)
  const base: string = (await ann.send('POST', '/api/bases', { title: 'Sales' })).body.id
  expect((await ann.edit(base, 0, people, add('r_ada', { Name: 'Ada', Stage: 'Lead' }))).status).toBe(200)
  const give = async (role: string | null) => {
    expect(await team.share(app, ann.who?.cookie ?? '', base, them, role)).toBe(200)
  }
  await give(role)
  const agent = (one: Browser, edits = true) => (one.who === undefined ? '' : team.agent(one.who, edits))
  const read = async () => (await ann.send('GET', `/api/bases/${base}`)).body
  const records = async () => (await read()).base.tables.t_people.records
  return { team, give, agent, app, ann, ben, base, read, records }
}

test('two people change one base, and each sees the other', async () => {
  const { ann, ben, base, records } = await shared()
  const next = await ben.live(base, 1)
  await next('base')
  expect((await ann.edit(base, 1, set('r_ada', { Deal: 5 }))).status).toBe(200)
  expect((await next('changed')).change).toMatchObject({ revision: 2, byName: 'ann', says: 'Test' })
  expect((await ben.edit(base, 1, set('r_ada', { Stage: 'Customer' }))).status).toBe(200)
  const clash = await ben.edit(base, 1, set('r_ada', { Deal: 9 }))
  expect(clash).toMatchObject({
    status: 409,
    body: { message: 'ann changed this in the meantime. Look at it again first' },
  })
  expect((await records()).r_ada.values.f_deal).toBe(5)
})
test('roles are held to by the server, and removal closes the page', async () => {
  const { give, app, ben, base } = await shared('commenter')
  expect((await ben.edit(base, 1, set('r_ada', { Deal: 1 }))).status).toBe(403)
  expect((await ben.edit(base, 1, { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Hi' })).status).toBe(
    200,
  )
  expect((await ben.send('DELETE', `/api/bases/${base}`)).status).toBe(403)
  const next = await ben.live(base)
  await give(null)
  expect(await next('closed')).toMatchObject({ why: 'no_access' })
  expect((await ben.send('GET', `/api/bases/${base}`)).status).toBe(404)
  for (const path of ['', '/history', '/runs', '/sharing', '/tables/People/csv'])
    expect((await new Browser(app).send('GET', `/api/bases/${base}${path}`)).status, path).toBe(401)
})
test('a page on another site cannot use the cookie', async () => {
  const { ann } = await shared()
  expect((await ann.send('POST', '/api/bases', { title: 'X' }, 'https://evil.example')).status).toBe(403)
})
test('people undo their own changes, and an older version comes back in one step', async () => {
  const { ann, ben, base, records } = await shared()
  const mine = (await ann.edit(base, 1, set('r_ada', { Deal: 5 }))).body.change
  const theirs = (await ben.edit(base, 2, set('r_ada', { Stage: 'Customer' }))).body.change
  expect((await ann.undo(base, theirs.id)).status).toBe(403)
  const undone = (await ann.undo(base, mine.id)).body.change
  expect((await records()).r_ada.values).toEqual({ f_name: 'Ada', f_stage: expect.any(String) })
  expect((await ann.undo(base, undone.id)).status).toBe(200)
  expect((await records()).r_ada.values.f_deal).toBe(5)
  expect((await ann.send('POST', `/api/bases/${base}/restore`, { revision: 1, changeId: 'restore-1' })).status).toBe(
    200,
  )
  expect((await records()).r_ada.values.f_deal).toBeUndefined()
})
test('everything is there after a restart, also past a snapshot', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
  const file = join(folder, 'test.db'),
    team = crew(origin),
    first = createTables({ people: team.people, database: file, origin }),
    ann = new Browser(first.app, team.join('ann'))
  const base = (await ann.send('POST', '/api/bases', { title: 'Sales' })).body.id
  await ann.edit(base, 0, people)
  for (let at = 0; at < 60; at++) await ann.edit(base, at + 1, add(`r_${at}`, { Name: `P${at}` }))
  const before = (await ann.send('GET', `/api/bases/${base}`)).body
  await first.close()
  const again = new Browser(start(file, [], team).app, ann.who)
  expect((await again.send('GET', `/api/bases/${base}`)).body).toEqual(before)
  expect(Object.keys(before.base.tables.t_people.records)).toHaveLength(60)
})

test('anyone with the link sends an open form, and a workflow answers', async () => {
  const { app, ann, base, records } = await shared()
  await ann.edit(
    base,
    1,
    {
      edit: 'addForm',
      id: 'm_ask',
      table: 'People',
      name: 'Ask us',
      open: true,
      questions: [{ field: 'Name', required: true }],
    },
    {
      edit: 'addWorkflow',
      id: 'w_1',
      table: 'People',
      name: 'New lead',
      when: 'submitted',
      steps: [{ kind: 'set', values: { Stage: 'Lead' } }],
    },
  )
  const stranger = new Browser(app),
    form = `/api/forms/${base}/m_ask`
  const shown = await stranger.send('GET', form)
  expect(shown.body.form.name).toBe('Ask us')
  expect(JSON.stringify(shown.body)).not.toContain('Ada')
  expect((await stranger.send('POST', form, { answers: {} })).body.message).toBe('Name: This one is needed')
  expect((await stranger.send('POST', form, { answers: { f_name: 'Zoe', f_deal: 1_000_000 } })).status).toBe(200)
  const zoe: Answer = Object.values(await records()).find((row: Answer) => row.values.f_name === 'Zoe')
  expect(zoe).toMatchObject({ by: 'Ask us', values: { f_name: 'Zoe', f_stage: expect.any(String) } })
  expect(zoe.values.f_deal).toBeUndefined()
  expect((await ann.send('GET', `/api/bases/${base}/runs`)).body.runs).toMatchObject([
    { workflow: 'w_1', records: 1, problem: null },
  ])
  const history = (await ann.send('GET', `/api/bases/${base}/history`)).body.changes
  expect(history.slice(0, 2).map((one: Answer) => one.says)).toEqual(['Workflow: New lead', 'Form: Ask us'])
  await ann.edit(base, 4, { edit: 'changeForm', form: 'Ask us', open: false })
  expect((await stranger.send('POST', form, { answers: { f_name: 'Late' } })).status).toBe(404)
})
test('workflows post only to hosts the server allows', async () => {
  const got: Answer[] = []
  const hook = createServer((request, response) => {
    let text = ''
    request.on('data', (part) => (text += part))
    request.on('end', () => {
      got.push(JSON.parse(text))
      response.end('ok')
    })
  })
  await new Promise<void>((done) => hook.listen(0, '127.0.0.1', done))
  closing.push(() => hook.close())
  const host = `127.0.0.1:${(hook.address() as AddressInfo).port}`
  for (const [sendTo, problem] of [
    [[host], null],
    [[], expect.stringContaining('does not send to')],
  ] as const) {
    const { ann, base } = await shared('editor', sendTo)
    await ann.edit(base, 1, {
      edit: 'addWorkflow',
      table: 'People',
      name: 'Tell',
      steps: [{ kind: 'send', url: `http://${host}/x` }],
    })
    await ann.edit(base, 2, add('r_new', { Name: 'New', Stage: 'Lead' }))
    await expect
      .poll(async () => (await ann.send('GET', `/api/bases/${base}/runs`)).body.runs)
      .toMatchObject([{ problem }])
  }
  await expect
    .poll(() => got)
    .toMatchObject([{ workflow: 'Tell', table: 'People', record: { name: 'New', values: { Stage: 'Lead' } } }])
})

test('an agent works through MCP, is named, and is held to the same rules', async () => {
  const { agent, app, ann, base, records } = await shared()
  const key = agent(ann)
  const connect = async (token: string) => {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
        fetch: async (url, init) => app.request(String(url), init as RequestInit),
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    )
    closing.push(() => void client.close())
    const forKit = async (name: string, args: Record<string, unknown> = {}) => ({
      tool: (await client.listTools()).tools.find((one) => one.name === name)?._meta?.kit,
      result: (await client.callTool({ name, arguments: args }))._meta?.kit,
    })
    const call = async (name: string, args: object = {}) => {
      const result: Answer = await client.callTool({ name, arguments: args as Record<string, unknown> })
      const { text } = result.content[0]
      return result.isError === true ? text : JSON.parse(text)
    }
    return { call, forKit }
  }
  const { call, forKit } = await connect(key)
  expect((await call('list_bases')).bases).toMatchObject([{ id: base, title: 'Sales', role: 'owner' }])
  expect((await call('list_bases', { text: 'SAL' })).bases).toHaveLength(1)
  expect((await call('list_bases', { text: 'Stock' })).bases).toEqual([])
  // What Agent Kit goes by: docs/product-contract.md there.
  expect(await forKit('list_bases')).toEqual({
    tool: { v: 1, actionVersion: 1, scope: 'read', retry: 'read', home: { search: 'text' } },
    result: {
      items: [
        {
          id: base,
          title: 'Sales',
          type: 'base',
          at: expect.stringMatching(/^\d{4}-.*Z$/),
          open: { tool: 'read_base', arguments: { base } },
        },
      ],
    },
  })
  const wrong = { base, revision: 1, says: 'x', edits: [{ edit: 'noSuchEdit' }] }
  expect((await forKit('edit_base', wrong)).result).toEqual({ refused: 'request' })
  // It may be that they lost it, so whoever shows a base has to stop.
  expect((await forKit('read_base', { base: 'a_notmine' })).result).toBeUndefined()
  const read = await call('read_base', { base })
  expect(read.tables).toMatchObject([
    { name: 'People', records: 1, fields: [{ name: 'Name' }, { options: ['Lead', 'Customer'] }, {}] },
  ])
  expect((await call('list_edits', { names: ['addField'] })).edits[0].input.properties).toHaveProperty('field')
  const done = await call('edit_base', {
    base,
    revision: 1,
    says: 'Add Bob',
    edits: [add('r_bob', { Name: 'Bob', Stage: 'Customer', Deal: 7 })],
  })
  expect(done).toMatchObject({ revision: 2, made: ['r_bob'] })
  // Somebody else wrote the same value first, which an agent that counts up has to hear.
  const late = { base, revision: 1, says: 'x', edits: [set('r_bob', { Deal: 7 })] }
  expect(await call('edit_base', late)).toContain('has changed since revision 1')
  expect(await call('edit_base', { ...late, revision: 2 })).not.toContain('has changed since')
  const lead = { rules: [{ field: 'Stage', test: 'is', value: 'Customer' }] }
  expect((await call('read_records', { base, table: 'People', filter: lead })).records).toEqual([
    { id: 'r_bob', values: { Name: 'Bob', Stage: 'Customer', Deal: 7 } },
  ])
  expect(
    await call('summarize_records', { base, table: 'People', by: 'Stage', measure: { how: 'sum', field: 'Deal' } }),
  ).toMatchObject({ records: 2, value: 7 })
  expect((await call('base_history', { base })).changes[0]).toMatchObject({
    byName: 'Claude for ann',
    via: 'agent',
    says: 'Add Bob',
  })
  expect(await call('edit_base', { base, revision: 2, says: 'x', edits: [set('r_bob', { Stage: 'Won' })] })).toContain(
    '"Lead", "Customer"',
  )
  await ann.edit(base, 2, set('r_bob', { Deal: 8 }))
  expect(await call('edit_base', { base, revision: 2, says: 'x', edits: [set('r_bob', { Deal: 9 })] })).toContain(
    'Refused (changed_since)',
  )
  expect(await call('undo_change', { base, change: done.change })).toContain('no longer be undone')
  expect((await records()).r_bob.values.f_deal).toBe(8)
  const { call: looking } = await connect(agent(ann, false))
  expect((await looking('read_base', { base })).mayEdit).toBe(false)
  expect(read.mayEdit).toBe(true)
  await call('edit_base', { base, revision: 3, says: 'New value', edits: [set('r_bob', { Deal: 12 })] })
  expect(
    await call('edit_base', { base, revision: 3, says: 'Stale value', edits: [set('r_bob', { Deal: 13 })] }),
  ).toContain('Refused (changed_since)')
  expect((await records()).r_bob.values.f_deal).toBe(12)
  expect(await looking('edit_base', { base, revision: 3, says: 'x', edits: [set('r_bob', { Deal: 1 })] })).toContain(
    'reading only',
  )
})
test('a program does the same over plain HTTP', async () => {
  const { agent, app, ann, base } = await shared()
  const key = agent(ann)
  const send = async (method: string, path: string, body?: unknown): Promise<Reply> => {
    const response = await app.request(`/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }
  const csv = 'Task,Hours,Due\nCall,1.5,2026-02-01\n"Write, send",2,2026-02-02\n'
  const made = await send('POST', `/bases/${base}/import`, { name: 'Tasks', csv, changeId: 'import-tasks' })
  expect(made.status).toBe(200)
  expect(
    (await send('POST', `/bases/${base}/import`, { name: 'Tasks', csv, changeId: 'import-tasks' })).body.change,
  ).toBe(made.body.change)
  const filter = encodeURIComponent(JSON.stringify({ rules: [{ field: 'Hours', test: 'more', value: 1.5 }] }))
  const found = await send(
    'GET',
    `/bases/${base}/records?table=Tasks&filter=${filter}&fields=${encodeURIComponent('["Task"]')}`,
  )
  expect(found.body).toMatchObject({ count: 1, records: [{ values: { Task: 'Write, send' } }] })
  expect((await send('GET', `/bases/${base}/csv?table=Tasks`)).body.csv).toBe(
    csv.replaceAll('\n', '\r\n').replace('2,2026', '2,2026'),
  )
  expect((await send('GET', `/bases/${base}/records?table=Nope`)).status).toBe(404)
  expect((await ann.send('GET', '/v1/bases')).status).toBe(401)
  expect(Object.keys((await send('GET', '/openapi.json')).body.paths)).toContain('/bases/{base}/records')
})
test('an agent renames, copies and restores a base, as far as its person may', async () => {
  const { agent: tokenOf, app, ann, ben, base, records } = await shared('viewer')
  const agentOf = async (person: Browser, edits = true) => {
    const key = tokenOf(person, edits)
    return async (path: string, body: unknown): Promise<Reply> => {
      const headers = { Authorization: `Bearer ${key}` }
      const response = await app.request(`/v1${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
      return { status: response.status, body: await response.json() }
    }
  }
  const agent = await agentOf(ann)
  const titles = async () => (await ann.send('GET', '/api/bases')).body.bases.map((one: Answer) => one.title).sort()
  const next = await ben.live(base, 1)
  expect(await next('base')).toMatchObject({ title: 'Sales' })
  expect((await agent(`/bases/${base}/rename`, { title: ' Clients ' })).body).toEqual({ base, title: 'Clients' })
  expect(await next('base')).toMatchObject({ title: 'Clients' })

  const copy = (await agent(`/bases/${base}/duplicate`, { title: 'Next year' })).body
  expect(copy).toMatchObject({ revision: 0, address: `${origin}/#${copy.base}` })
  const copied = (await ann.send('GET', `/api/bases/${copy.base}`)).body.base
  expect(copied.tables.t_people.records).toHaveProperty('r_ada')
  expect((await ben.send('GET', `/api/bases/${copy.base}`)).status).toBe(404)

  await ann.edit(base, 1, set('r_ada', { Name: 'Eva' }), add('r_bob', { Name: 'Bob' }))
  await ann.edit(base, 2, set('r_ada', { Deal: 3 }))
  const asked = { revision: 1, changeId: 'back-to-one' }
  const back = await agent(`/bases/${base}/restore`, asked)
  expect(back.body).toMatchObject({ revision: 4 })
  expect((await agent(`/bases/${base}/restore`, asked)).body).toEqual(back.body)
  expect(await records()).toMatchObject({ r_ada: { values: { f_name: 'Ada' } } })
  expect(Object.keys(await records())).toEqual(['r_ada'])
  expect((await ann.send('GET', `/api/bases/${base}/history`)).body.changes[0].byName).toBe('Claude for ann')
  expect((await agent(`/bases/${base}/undo`, { change: back.body.change })).status).toBe(200)
  expect(Object.keys(await records()).sort()).toEqual(['r_ada', 'r_bob'])

  for (const other of [await agentOf(ben), await agentOf(ann, false)]) {
    expect((await other(`/bases/${base}/rename`, { title: 'Mine' })).status).toBe(403)
    expect((await other(`/bases/${base}/restore`, { revision: 1 })).status).toBe(403)
  }
  expect((await (await agentOf(ann, false))(`/bases/${base}/duplicate`, { title: 'Mine' })).status).toBe(403)
  expect(await titles()).toEqual(['Clients', 'Next year'])
})

test('a keyed operation commits once across HTTP and MCP and only the same connection may check it', async () => {
  const { app, agent, ben, base, ann, give } = await shared()
  const pass = agent(ben)
  const request = (token: string, path: string, data?: object) =>
    app.request(`/v1/bases/${base}${path}`, {
      method: data ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(data ? { body: JSON.stringify(data) } : {}),
    })
  const body = { operationKey: '1234', revision: 1, says: 'Add one', edits: [add('r_liz', { Name: 'Liz' })] }
  const [a, b] = await Promise.all([request(pass, '/edits', body), request(pass, '/edits', body)])
  const result = await a.json()
  expect(result).toMatchObject({ revision: 2, made: ['r_liz'] })
  expect(await b.json()).toEqual(result)
  expect((await request(pass, '/edits', { ...body, says: 'different' })).status).toBe(409)
  expect((await request(agent(ann), '/outcome?operationKey=1234')).status).toBe(404)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      fetch: async (url, init) => app.request(String(url), init as RequestInit),
      requestInit: { headers: { authorization: `Bearer ${pass}` } },
    }),
  )
  closing.push(() => void client.close())
  const call = (name: string, args: object) => client.callTool({ name, arguments: { base, ...args } })
  expect((await call('edit_base', body)).structuredContent).toEqual(result)
  expect((await call('edit_outcome', { operationKey: '1234' })).structuredContent).toMatchObject({
    revision: 2,
    status: 'committed',
  })
  expect((await call('read_record', { table: 't_people', record: 'r_liz' })).structuredContent).toMatchObject({
    record: { id: 'r_liz' },
  })
  const legacy = { changeId: 'test', revision: 2, says: 'Price', edits: [set('r_liz', { Deal: 1 })] }
  for (const [cost, revision] of [
    [1, 3],
    [1, 3],
    [2, 4],
  ] as const) {
    const r = await request(pass, '/edits', {
      ...legacy,
      revision: cost === 2 ? 3 : 2,
      edits: [set('r_liz', { Deal: cost })],
    })
    expect(await r.json()).toMatchObject({ revision })
  }
  await give(null)
  expect((await request(pass, '/outcome?operationKey=1234')).status).toBe(404)
  expect((await call('read_record', { table: 't_people', record: 'r_liz' })).isError).toBe(true)
})
