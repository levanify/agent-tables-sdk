import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Pretender } from '@agent-access/client/testing'
import type { Base, RawEdit } from '@agent-tables/engine'
import { keeping, stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { expect, test } from 'vitest'
import { crew } from './crew.ts'
import type { Mail } from './services/mail.ts'
import { closing, newStore, serve, TestClock } from './test-server.ts'

const origin = 'http://localhost:4500',
  minute = 60_000,
  day = 24 * 60 * minute
const said = keeping({ message: Schema.optional(Schema.String) })
const ranShape = Schema.Struct({
  runs: Schema.Array(
    Schema.Struct({
      id: Schema.NullOr(Schema.String),
      workflow: Schema.String,
      records: Schema.Finite,
      problem: Schema.NullOr(Schema.String),
      took: Schema.NullOr(Schema.Finite),
      waiting: Schema.Finite,
      steps: Schema.Array(keeping({ says: Schema.String })),
    }),
  ),
})

/** A server that can be stopped and started again on the same file, with one base in it. */
async function setUp({
  start = '2026-01-05T10:00:00Z',
  sendTo = [],
  mail,
}: {
  start?: string
  sendTo?: readonly string[]
  mail?: Mail
} = {}) {
  const database = await newStore(),
    clock = new TestClock(start)
  const team = crew(origin),
    there: Record<string, Pretender> = {}
  const enter = (name: string) => (there[name] ??= team.join(name)),
    cookieOf = (name: string) => there[name]?.cookie ?? ''
  enter('ann')
  const open = () => serve({ people: team.people, database, origin, sendTo, clock, mail })
  let tables = await open(),
    turn = 0
  const stop = () => tables.close()
  const send = async (method: string, path: string, body?: unknown, who = 'ann') => {
    const response = await tables.app.request(path, {
      method,
      headers: { Cookie: cookieOf(who), Origin: origin, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: stored(said)(await response.json()) }
  }
  const id = String((await send('POST', '/api/bases', { title: 'Sales' })).body.id),
    path = `/api/bases/${id}`
  const edit = async (...edits: readonly RawEdit[]) => {
    const { revision } = (await send('GET', path)).body
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: 'session-1', says: 'Test', edits }
    const reply = await send('POST', `${path}/changes`, sent)
    if (reply.status !== 200) throw new Error(reply.body.message)
  }
  await edit(
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_deal', name: 'Deal', kind: 'number' },
      ],
    },
    { edit: 'addTable', id: 't_log', name: 'Log', fields: [{ id: 'f_text', name: 'Text', kind: 'text' }] },
    { edit: 'addRecords', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada', Deal: 5 } }] },
  )
  return {
    id,
    path,
    clock,
    send,
    edit,
    stop,
    restart: async () => {
      await tables.close()
      tables = await open()
    },
    app: () => tables.app,
    base: async () => (await send('GET', path)).body.base as Base,
    log: async () => {
      const { tables } = (await send('GET', path)).body.base as Base
      return Object.values(tables.t_log?.records ?? {}).map(({ values }) => values.f_text)
    },
    runs: async () => stored(ranShape)((await send('GET', `${path}/runs`)).body).runs,
    invite: async (name: string, role: string) => {
      const them = enter(name)
      expect(await team.share(tables.app, cookieOf('ann'), id, them, role)).toBe(200)
    },
    key: async (edits = true) => team.agent(enter('ann'), edits),
  }
}
type Server = Awaited<ReturnType<typeof setUp>>
const writeLog = (text = 'Ran') => ({ kind: 'add', table: 'Log', values: { Text: text } })
const addWorkflow = (parts: object): RawEdit => ({
  edit: 'addWorkflow',
  id: 'w_1',
  table: 'People',
  name: 'W',
  ...parts,
})
const callHook = async (server: Server, address: string, body: string, headers: Record<string, string> = {}) => {
  const response = await server.app().request(address, { method: 'POST', body, headers })
  return { status: response.status, text: await response.text() }
}
interface Got {
  readonly method: string | undefined
  readonly url: string | undefined
  readonly headers: Readonly<Record<string, unknown>>
  readonly body: string
}
/** A server to send to, which answers with these statuses one after another, and then 200. */
async function listen(...statuses: readonly number[]) {
  const got: Got[] = [],
    left = [...statuses]
  const hook = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => {
      body += part
    })
    request.on('end', () => {
      got.push({ method: request.method, url: request.url, headers: request.headers, body })
      const status = left.shift() ?? 200
      response.writeHead(status, status === 302 ? { Location: '/elsewhere' } : {})
      response.end('ok')
    })
  })
  await new Promise<void>((done) => hook.listen(0, '127.0.0.1', done))
  closing.push(() => {
    hook.closeAllConnections()
    hook.close()
  })
  return { got, host: `127.0.0.1:${(hook.address() as AddressInfo).port}` }
}

test('a schedule runs on time, once if it was missed, and not at all while it is off', async () => {
  const server = await setUp()
  const schedule = { every: 'day', at: '09:00', zone: 'Asia/Singapore' }
  await server.edit(addWorkflow({ when: 'schedule', schedule, steps: [writeLog()] }))
  await server.clock.pass(14 * 60 * minute + 59 * minute)
  expect(await server.log()).toEqual([])
  await server.clock.pass(minute)
  expect(await server.log()).toEqual(['Ran'])
  await server.clock.pass(day)
  expect(await server.log()).toHaveLength(2)

  await server.stop()
  await server.clock.pass(3 * day)
  await server.restart()
  await server.clock.pass(0)
  expect(await server.log()).toHaveLength(3)
  await server.stop()
  await server.restart()
  await server.clock.pass(minute)
  expect(await server.log()).toHaveLength(3)
  await server.clock.pass(day)
  expect(await server.log()).toHaveLength(4)

  await server.edit({ edit: 'changeWorkflow', workflow: 'W', on: false })
  await server.clock.pass(day)
  await server.edit({ edit: 'changeWorkflow', workflow: 'W', on: true })
  await server.clock.pass(minute)
  expect(await server.log()).toHaveLength(4)
  await server.send('DELETE', server.path)
  await server.clock.pass(day)
  await server.send('POST', `${server.path}/bring-back`)
  expect(await server.log()).toHaveLength(4)
})
test('a schedule runs once a day while the clocks change, and one single time runs once', async () => {
  const server = await setUp({ start: '2099-10-31T12:00:00Z' })
  const zone = 'America/New_York'
  await server.edit(
    addWorkflow({ when: 'schedule', schedule: { every: 'day', at: '01:30', zone }, steps: [writeLog('Daily')] }),
    addWorkflow({
      id: 'w_2',
      name: 'Once',
      when: 'schedule',
      schedule: { every: 'once', date: '2099-11-01', at: '01:30', zone },
      steps: [writeLog('Once')],
    }),
  )
  await server.clock.pass(day)
  expect((await server.log()).toSorted()).toEqual(['Daily', 'Once'])
  await server.stop()
  await server.restart()
  await server.clock.pass(day)
  expect((await server.log()).toSorted()).toEqual(['Daily', 'Daily', 'Once'])
})
test('what a workflow writes sets off no other workflow, and a person who changes a record does', async () => {
  const server = await setUp()
  await server.edit(
    addWorkflow({ when: 'changed', fields: ['Deal'], steps: [{ kind: 'set', values: { Deal: 1 } }, writeLog('A')] }),
    addWorkflow({ id: 'w_2', name: 'B', when: 'added', table: 'Log', steps: [writeLog('B')] }),
  )
  await server.edit({ edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Deal: 9 } }] })
  expect(await server.log()).toEqual(['A'])
  expect((await server.runs()).map(({ workflow }) => workflow)).toEqual(['w_1'])
})

test('a webhook takes JSON at an address with a secret that is shown once', async () => {
  const server = await setUp()
  await server.edit(addWorkflow({ when: 'webhook', steps: [writeLog('{hook.order.items.0.name} for {hook.who}')] }))
  const make = async () =>
    String((await server.send('POST', `${server.path}/webhooks`, { workflow: 'w_1' })).body.address)
  const first = await make()
  expect(first).toContain(`${origin}/v1/hooks/${server.id}/w_1/`)
  const order = JSON.stringify({ who: 'Ada', order: { items: [{ name: 'Tea' }] } })
  expect(await callHook(server, first, order)).toEqual({ status: 200, text: '{}' })
  expect(await server.log()).toEqual(['Tea for Ada'])
  const secret = first.split('/').at(-1) ?? ''
  const open = first.slice(0, -secret.length - 1)
  expect((await callHook(server, open, order, { Authorization: `Bearer ${secret}` })).status).toBe(200)

  const everything = JSON.stringify([
    await server.send('GET', server.path),
    await server.send('GET', `${server.path}/history`),
    await server.send('GET', `${server.path}/runs`),
    await server.send('GET', `${server.path}/secrets`),
  ])
  expect(everything).not.toContain(secret)

  const wrong = [
    await callHook(server, `${open}/nope`, order),
    await callHook(server, first.replace(server.id, 'a_0'), order),
    await callHook(server, first.replace('w_1', 'w_9'), order),
    await callHook(server, open, order),
  ]
  expect(new Set(wrong.map((one) => JSON.stringify(one))).size).toBe(1)
  expect(wrong[0]?.status).toBe(404)
  expect((await callHook(server, first, '{"a":')).status).toBe(400)
  expect((await callHook(server, first, JSON.stringify('x'.repeat(300_000)))).status).toBe(413)

  const second = await make()
  expect((await callHook(server, first, order)).status).toBe(404)
  expect((await callHook(server, second, order)).status).toBe(200)
  await server.edit({ edit: 'changeWorkflow', workflow: 'W', on: false })
  expect((await callHook(server, second, order)).status).toBe(404)
  expect(await server.log()).toHaveLength(3)
})
test('a webhook takes only so many calls a minute', async () => {
  const server = await setUp()
  await server.edit(addWorkflow({ when: 'webhook', steps: [writeLog()] }))
  const address = String((await server.send('POST', `${server.path}/webhooks`, { workflow: 'W' })).body.address)
  const statuses: number[] = []
  for (let count = 0; count < 61; count++) statuses.push((await callHook(server, address, '')).status)
  expect([statuses.at(-2), statuses.at(-1)]).toEqual([200, 429])
  await server.clock.pass(2 * minute)
  expect((await callHook(server, address, '')).status).toBe(200)
})

test('a send that fails is tried again with growing waits, also after a restart, and never once it arrived', async () => {
  const { got, host } = await listen(503, 503)
  const server = await setUp({ sendTo: [host] })
  await server.edit(
    addWorkflow({ when: 'pressed', steps: [{ kind: 'send', url: `http://${host}/x`, body: '"{Name}"' }] }),
  )
  await server.send('POST', `${server.path}/press`, { workflow: 'W', records: ['r_ada'] })
  await expect
    .poll(async () => (await server.runs())[0]?.steps[0])
    .toMatchObject({
      waiting: 1,
      problem: `${host} answered 503`,
      again: '2026-01-05T10:00:10.000Z',
    })
  await server.clock.pass(9_000)
  expect(got).toHaveLength(1)
  await server.stop()
  await server.restart()
  await server.clock.pass(1_000)
  await expect.poll(async () => (await server.runs())[0]?.steps[0]?.again).toBe('2026-01-05T10:01:10.000Z')
  expect(got).toHaveLength(2)
  await server.clock.pass(minute)
  await expect
    .poll(async () => (await server.runs())[0])
    .toMatchObject({
      waiting: 0,
      problem: null,
      took: 70_000,
      steps: [{ says: `Send 1 message to ${host}`, sent: 1 }],
    })
  await server.stop()
  await server.restart()
  await server.clock.pass(day)
  expect((await server.runs())[0]?.waiting).toBe(0)
  expect(got.map(({ body }) => body)).toEqual(['"Ada"', '"Ada"', '"Ada"'])
  expect(new Set(got.map(({ headers }) => headers['idempotency-key'])).size).toBe(1)
})
test('sending gives up after a few tries, at once if trying again cannot help, and when it is turned off', async () => {
  const { got, host } = await listen(500, 500, 500, 500, 500, 404, 302, 500)
  const server = await setUp({ sendTo: [host] })
  await server.edit(addWorkflow({ when: 'pressed', steps: [{ kind: 'send', url: `http://${host}/x` }] }))
  const press = () => server.send('POST', `${server.path}/press`, { workflow: 'W', records: ['r_ada'] })
  await press()
  for (const [tries, wait] of [0, minute / 6, minute, 10 * minute, 60 * minute].entries()) {
    await server.clock.pass(wait)
    await expect.poll(() => got.length).toBe(tries + 1)
    await expect
      .poll(async () => {
        const [run] = await server.runs()
        return run?.problem !== null || run.steps[0]?.again !== undefined
      })
      .toBe(true)
  }
  expect((await server.runs())[0]).toMatchObject({ waiting: 0, problem: `${host} answered 500` })
  for (const problem of [`${host} answered 404`, `${host} wants this sent somewhere else, which is not done`]) {
    await press()
    await expect.poll(async () => (await server.runs())[0]).toMatchObject({ waiting: 0, problem })
  }
  await press()
  await expect.poll(async () => (await server.runs())[0]?.steps[0]?.again).toBeDefined()
  await server.edit({ edit: 'changeWorkflow', workflow: 'W', on: false })
  await server.clock.pass(minute)
  await expect.poll(async () => (await server.runs())[0]?.problem).toContain('turned off')
  expect(got).toHaveLength(8)
})
test('a secret header goes to its host and is shown to nobody', async () => {
  const { got, host } = await listen(),
    other = await listen()
  const server = await setUp({ sendTo: [host, other.host] })
  await server.invite('ben', 'viewer')
  await server.edit(
    addWorkflow({
      when: 'pressed',
      steps: [
        { kind: 'send', url: `http://${host}/{Name}`, method: 'PUT', headers: { 'X-Deal': '{Deal}' } },
        { kind: 'send', url: `http://${other.host}/` },
      ],
    }),
  )
  const secret = { host, name: 'Authorization', value: 'Bearer hush' }
  expect((await server.send('POST', `${server.path}/secrets`, secret, 'ben')).status).toBe(403)
  expect((await server.send('POST', `${server.path}/secrets`, { ...secret, host: 'x.example' })).status).toBe(400)
  expect((await server.send('POST', `${server.path}/secrets`, { ...secret, value: 'a\r\nb: c' })).status).toBe(400)
  expect((await server.send('POST', `${server.path}/secrets`, secret)).status).toBe(200)
  expect((await server.send('GET', `${server.path}/secrets`, undefined, 'ben')).body).toMatchObject({
    headers: [{ host, name: 'Authorization' }],
  })
  await server.send('POST', `${server.path}/press`, { workflow: 'W', records: ['r_ada'] })
  await expect.poll(() => got.length + other.got.length).toBe(2)
  expect(got[0]).toMatchObject({
    method: 'PUT',
    url: '/Ada',
    headers: { authorization: 'Bearer hush', 'x-deal': '5', 'content-type': 'application/json' },
  })
  expect(other.got[0]?.headers).not.toHaveProperty('authorization')
  await expect.poll(async () => (await server.runs())[0]?.waiting).toBe(0)
  for (const place of ['', '/history', '/runs', '/secrets'])
    expect(JSON.stringify(await server.send('GET', server.path + place, undefined, 'ben'))).not.toContain('hush')
  await server.send('POST', `${server.path}/secrets`, { ...secret, name: 'authorization', value: null })
  expect((await server.send('GET', `${server.path}/secrets`)).body.headers).toEqual([])
})

test('editors press a button for chosen records that pass its rules, and nobody else does', async () => {
  const server = await setUp()
  await server.invite('ben', 'commenter')
  await server.edit(
    addWorkflow({
      when: 'pressed',
      filter: { rules: [{ field: 'Deal', test: 'more', value: 1 }] },
      steps: [writeLog('{Name}')],
    }),
    { edit: 'addRecords', table: 'People', records: [{ id: 'r_bob', values: { Name: 'Bob' } }] },
  )
  const press = (records: readonly string[], who?: string) =>
    server.send('POST', `${server.path}/press`, { workflow: 'W', records }, who)
  expect((await press(['r_ada'], 'ben')).status).toBe(403)
  expect((await press(['r_bob'])).body.message).toContain('does not pass')
  expect((await press(['constructor'])).status).toBe(404)
  expect((await press([])).status).toBe(400)
  expect((await press(['r_ada', 'r_ada'])).body).toMatchObject({ records: 1, problem: null })
  expect(await server.log()).toEqual(['Ada'])
  const { changes } = (await server.send('GET', `${server.path}/history`)).body
  expect(changes).toMatchObject([{ byName: 'W', via: 'workflow', says: 'Workflow: W' }, {}, {}])
  await server.edit({ edit: 'changeWorkflow', workflow: 'W', on: false })
  expect((await press(['r_ada'])).body.message).toContain('is off')
})
test('a run that fails saves and sends nothing, and says what went wrong', async () => {
  const { got, host } = await listen()
  const server = await setUp({ sendTo: [host] })
  await server.edit(
    addWorkflow({
      when: 'pressed',
      steps: [writeLog(), { kind: 'send', url: `http://${host}/` }, { kind: 'set', values: { Deal: '{Name}' } }],
    }),
  )
  await server.send('POST', `${server.path}/press`, { workflow: 'W', records: ['r_ada'] })
  expect((await server.runs())[0]).toMatchObject({
    problem: 'Deal needs a number, not "Ada"',
    waiting: 0,
    steps: [{ says: 'Add 1 record to Log' }, { says: `Send 1 message to ${host}` }],
  })
  expect(await server.log()).toEqual([])
  await server.clock.pass(day)
  expect(got).toEqual([])
})
test('an email that is taken while the server stops is not sent again', async () => {
  const sent: string[] = []
  let take = () => {}
  const mail: Mail = async ({ to }) => {
    sent.push(to)
    await new Promise<void>((done) => {
      take = done
    })
  }
  const server = await setUp({ mail })
  const letter = { kind: 'email', to: 'ada@example.com', subject: 'Hi', text: 'Hi' }
  await server.edit(addWorkflow({ when: 'pressed', steps: [letter] }))
  await server.send('POST', `${server.path}/press`, { workflow: 'W', records: ['r_ada'] })
  await expect.poll(() => sent).toHaveLength(1)
  const again = server.restart()
  await new Promise((done) => setTimeout(done, 100))
  take()
  await again
  await server.clock.pass(minute)
  expect(await server.runs()).toMatchObject([{ waiting: 0, problem: null }])
  expect(sent).toHaveLength(1)
}, 30_000)
test('one base cannot flood the server with runs or messages', async () => {
  const { host } = await listen()
  const server = await setUp({ sendTo: [host] })
  await server.edit(addWorkflow({ steps: [writeLog()] }))
  const add = (count: number): RawEdit => ({
    edit: 'addRecords',
    table: 'People',
    records: Array.from({ length: count }, () => ({ values: { Name: 'New' } })),
  })
  for (let count = 0; count < 303; count++) await server.edit(add(1))
  expect(await server.log()).toHaveLength(300)
  expect((await server.runs())[0]?.problem).toContain('at most 300 times a minute')
  expect((await server.runs())[1]?.problem).toBeNull()
  await server.clock.pass(2 * minute)
  await server.edit({ edit: 'changeWorkflow', workflow: 'W', steps: [{ kind: 'send', url: `http://${host}/` }] })
  await server.edit(add(1_001))
  expect((await server.runs())[0]).toMatchObject({
    waiting: 0,
    problem: expect.stringContaining('at most 1000 messages'),
  })
}, 60_000)

test('an agent tries a workflow, runs it, reads its runs and sets up a webhook', async () => {
  const server = await setUp()
  const [key, reader] = [await server.key(), await server.key(false)]
  const ask = async (path: string, body?: object, token = key) => {
    const response = await server.app().request(`/v1/bases/${server.id}/workflows/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: stored(said)(await response.json()) }
  }
  await server.edit(
    addWorkflow({ when: 'pressed', steps: [{ kind: 'set', values: { Deal: 7 } }] }),
    addWorkflow({ id: 'w_2', name: 'Hook', when: 'webhook', on: false, steps: [writeLog('{hook.x}')] }),
  )
  const before = await server.base()
  expect((await ask('try', { workflow: 'W', record: 'r_ada' }, reader)).body).toEqual({
    fits: true,
    steps: [
      expect.objectContaining({
        says: 'Change 1 record in People',
        shows: [{ did: 'changed', table: 'People', record: 'Ada', values: { Deal: 7 } }],
      }),
    ],
  })
  expect((await ask('try', { workflow: 'Hook', data: { x: 'Hello' } })).body.steps).toMatchObject([
    { shows: [{ did: 'added', table: 'Log', values: { Text: 'Hello' } }] },
  ])
  expect(await server.base()).toEqual(before)
  expect(await server.runs()).toEqual([])
  expect((await ask('run', { workflow: 'W', records: ['r_ada'] }, reader)).status).toBe(403)
  expect((await ask('run', { workflow: 'W', records: ['r_ada'] })).body).toMatchObject({ problem: null, records: 1 })
  expect((await ask('runs?workflow=W')).body.runs).toMatchObject([{ workflow: 'w_1' }])
  expect((await ask('runs?workflow=Hook')).body.runs).toEqual([])
  expect((await ask('webhook', { workflow: 'Hook' }, reader)).status).toBe(403)
  expect((await ask('webhook', { workflow: 'Hook' })).body.address).toContain('/v1/hooks/')
  expect((await ask('webhook', { workflow: 'W' })).status).toBe(400)
})
