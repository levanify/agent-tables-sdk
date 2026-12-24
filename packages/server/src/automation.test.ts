import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { type AddressInfo, createServer as createSocket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test } from 'vitest'
import { z } from 'zod'
import { signatureOf } from './change-hooks.ts'
import type { Clock } from './clock.ts'
import { createTables } from './index.ts'
import { type Mail, smtpMail } from './mail.ts'
import { Answers, Scripts } from './scripts.ts'

const origin = 'http://localhost:4500',
  minute = 60_000,
  hour = 60 * minute
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close()
})
/** Time that stands still until a test moves it. */
class TestClock implements Clock {
  #now = Date.parse('2026-01-05T10:00:00Z')
  readonly #waiting = new Set<{ readonly at: number; readonly wake: () => void }>()
  readonly now = () => this.#now
  readonly after = (milliseconds: number, wake: () => void) => {
    const one = { at: this.#now + milliseconds, wake }
    this.#waiting.add(one)
    return () => void this.#waiting.delete(one)
  }
  pass(milliseconds: number): void {
    const end = this.#now + milliseconds
    for (;;) {
      const [next] = [...this.#waiting].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)
      if (next === undefined) break
      this.#waiting.delete(next)
      this.#now = Math.max(this.#now, next.at)
      next.wake()
    }
    this.#now = end
  }
}
/** Until it is so. A busy machine takes its time. */
const soon = <T>(read: () => T) => expect.poll(read, { timeout: 15_000 })
const said = z.record(z.string(), z.json())
type Said = z.output<typeof said>
const base = (steps: readonly object[], parts: object = {}): RawEdit => ({
  edit: 'addWorkflow',
  id: 'w_1',
  table: 'People',
  name: 'W',
  when: 'pressed',
  steps,
  ...parts,
})
async function setUp({ sendTo = [] as readonly string[], mail }: { sendTo?: readonly string[]; mail?: Mail } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
  const clock = new TestClock(),
    open = () => createTables({ database: join(folder, 'test.db'), origin, sendTo, clock, mail })
  let tables = open(),
    turn = 0
  const stop = () => tables.close()
  closing.push(stop)
  const cookies: Record<string, string> = {}
  const send = async (method: string, path: string, body?: unknown, who = 'ann') => {
    const response = await tables.app.request(path, {
      method,
      headers: who.startsWith('Bearer')
        ? { Authorization: who, 'Content-Type': 'application/json' }
        : { Cookie: cookies[who] ?? '', Origin: origin, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    cookies[who] = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookies[who] ?? ''
    return { status: response.status, body: said.parse(await response.json()) }
  }
  const signUp = (name: string, invite?: string) =>
    send('POST', '/api/sign-up', { name, email: `${name}@example.com`, password: 'long enough 1', invite }, name)
  await signUp('ann')
  const id = String((await send('POST', '/api/bases', { title: 'Sales' })).body.id),
    path = `/api/bases/${id}`,
    v1 = `/v1/bases/${id}`
  const edit = async (...edits: readonly RawEdit[]) => {
    const { revision } = (await send('GET', path)).body
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: 'session-1', says: 'Test', edits }
    const reply = await send('POST', `${path}/changes`, sent)
    if (reply.status !== 200) throw new Error(String(reply.body.message))
  }
  await edit(
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_deal', name: 'Deal', kind: 'number' },
        { id: 'f_mail', name: 'Email', kind: 'email' },
        { id: 'f_owner', name: 'Owner', kind: 'person' },
      ],
    },
    { edit: 'addTable', id: 't_log', name: 'Log', fields: [{ id: 'f_text', name: 'Text', kind: 'text' }] },
    {
      edit: 'addRecords',
      table: 'People',
      records: [{ id: 'r_ada', values: { Name: 'Ada', Deal: 5, Email: 'ada@example.com' } }],
    },
  )
  const key = `Bearer ${String((await send('POST', '/api/keys', { name: 'Claude', edits: true })).body.key)}`
  const runs = async () => (await send('GET', `${path}/runs`)).body.runs as readonly Said[]
  return {
    id,
    path,
    v1,
    key,
    clock,
    send,
    edit,
    stop,
    runs,
    restart: () => {
      tables = open()
    },
    press: async () => (await send('POST', `${path}/press`, { workflow: 'W', records: ['r_ada'] })).body,
    attempt: async (who = key) =>
      (await send('POST', `${v1}/workflows/try`, { workflow: 'W', record: 'r_ada' }, who)).body,
    log: async () => {
      const { tables } = z
        .looseObject({ tables: z.record(z.string(), z.looseObject({ records: z.record(z.string(), z.any()) })) })
        .parse((await send('GET', path)).body.base)
      return Object.values(tables.t_log?.records ?? {}).map(({ values }) => values.f_text as unknown)
    },
    invite: async (name: string, role: string) => {
      const { body } = await send('POST', `${path}/members`, { email: `${name}@example.com`, role })
      await signUp(name, new URL(String(body.invite)).searchParams.get('invite') ?? '')
    },
  }
}
type Reply = number | { readonly status: number; readonly body: string }
interface Got {
  readonly url: string | undefined
  readonly headers: Readonly<Record<string, unknown>>
  readonly body: string
}
/** A service that answers with these one after another, and then with 200. */
async function listen(...replies: readonly Reply[]) {
  const got: Got[] = [],
    left = [...replies]
  const service = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => {
      body += part
    })
    request.on('end', () => {
      got.push({ url: request.url, headers: request.headers, body })
      const reply = left.shift() ?? 200
      response.writeHead(typeof reply === 'number' ? reply : reply.status)
      response.end(typeof reply === 'number' ? 'ok' : reply.body)
    })
  })
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done))
  closing.push(() => {
    service.closeAllConnections()
    service.close()
  })
  return { got, host: `127.0.0.1:${(service.address() as AddressInfo).port}` }
}
const setDeal = (deal: number): RawEdit => ({
  edit: 'setValues',
  table: 'People',
  records: [{ id: 'r_ada', values: { Deal: deal } }],
})

const email = { kind: 'email', to: '{Email}, {Owner}', subject: 'About {Name}', text: 'Deal: {Deal}' }
test('an email goes to a field and to a person, is tried again, and only shown when it is tried out', async () => {
  const sent: Parameters<Mail>[0][] = []
  let fails = 1
  const server = await setUp({
    mail: async (message) => {
      if (fails-- > 0) throw new Error('smtp://user:hunter2@mail refused')
      sent.push(message)
    },
  })
  await server.invite('ben', 'viewer')
  const { people } = (await server.send('GET', `${server.path}/people`)).body as {
    people: { id: string; name: string }[]
  }
  const ben = people.find(({ name }) => name === 'ben')?.id ?? ''
  await server.edit(
    { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Owner: [ben] } }] },
    base([email]),
  )
  expect(await server.attempt()).toMatchObject({
    steps: [
      {
        says: 'Send 2 emails',
        shows: [{ to: 'ben' }, { to: 'ada@example.com', subject: 'About Ada', text: 'Deal: 5' }],
      },
    ],
  })
  expect(sent).toEqual([])
  await server.press()
  await soon(async () => (await server.runs())[0]).toMatchObject({ waiting: 1 })
  expect(JSON.stringify(await server.runs())).not.toContain('hunter2')
  server.clock.pass(10_000)
  await soon(() => sent.map(({ to }) => to).toSorted()).toEqual(['ada@example.com', 'ben@example.com'])
  expect(sent[0]).toMatchObject({ subject: 'About Ada', text: 'Deal: 5' })
})
test('without mail everything else works and the run says why, and somebody who left gets nothing', async () => {
  const server = await setUp()
  await server.edit(base([email, { kind: 'add', table: 'Log', values: { Text: 'Ran' } }]))
  await server.press()
  await soon(async () => (await server.runs())[0]).toMatchObject({
    steps: [{ problem: 'This server has no mail set up. Its owner can do that with SMTP_URL and MAIL_FROM' }, {}],
  })
  expect(await server.log()).toEqual(['Ran'])
  expect((await server.send('GET', '/api/me')).body).toMatchObject({ canMail: false })
})
test('a base sends only so many emails a day', async () => {
  const sent: string[] = []
  const server = await setUp({ mail: async ({ to }) => void sent.push(to) })
  const to = Array.from({ length: 50 }, (_, at) => `p${at}@example.com`).join(',')
  await server.edit(base([{ ...email, to }]))
  for (let count = 0; count < 10; count++) expect(await server.press()).toMatchObject({ problem: null })
  expect(await server.press()).toMatchObject({
    problem: 'A base sends at most 500 emails a day, and today there were 500. Nothing was done',
  })
  await soon(() => sent.length).toBe(500)
  server.clock.pass(24 * hour)
  expect(await server.press()).toMatchObject({ problem: null })
})
test('SMTP gets one address and one line of subject, whatever is in them', async () => {
  const lines: string[] = []
  const service = createSocket((socket) => {
    socket.on('error', () => undefined)
    let isBody = false,
      rest = ''
    const say = (text: string) => socket.write(`${text}\r\n`)
    say('220 test')
    socket.on('data', (data) => {
      const parts = `${rest}${data}`.split('\r\n')
      rest = parts.pop() ?? ''
      for (const line of parts) {
        lines.push(line)
        if (isBody) {
          if (line === '.') {
            isBody = false
            say('250 ok')
          }
        } else if (line === 'DATA') {
          isBody = true
          say('354 go on')
        } else if (line === 'QUIT') {
          say('221 bye')
          socket.end()
        } else say(line.startsWith('RCPT') && line.includes('gone@') ? '550 nobody here' : '250 ok')
      }
    })
  })
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done))
  closing.push(() => service.close())
  const mail = smtpMail(`smtp://127.0.0.1:${(service.address() as AddressInfo).port}`, 'Tables <tables@example.com>')
  await mail({ to: 'ada@example.com', subject: 'Hi\r\nBcc: eve@example.com', text: 'Hello\n.\nAda' })
  expect(lines.filter((line) => line.startsWith('RCPT'))).toEqual(['RCPT TO:<ada@example.com>'])
  expect(lines).toContain('Subject: Hi Bcc: eve@example.com')
  expect(lines).toContain('From: Tables <tables@example.com>')
  expect(lines.some((line) => /^Bcc:/i.test(line))).toBe(false)
  await mail({ to: 'ada@example.com, eve@example.com', subject: 'x', text: 'x' }).catch(() => undefined)
  expect(lines.filter((line) => /RCPT.*eve/.test(line) && !line.includes('ada'))).toEqual([])
  await expect(mail({ to: 'gone@example.com', subject: 'x', text: 'x' })).rejects.toMatchObject({ responseCode: 550 })
})

test('each service gets its request over a connection that nobody can read again', async () => {
  const { got, host } = await listen()
  const server = await setUp({ sendTo: [host] })
  const at = `http://${host}`,
    account = 'bot@example.com',
    token = 'top-secret'
  const kept = [
    { name: 'Chat', app: 'slack', address: `${at}/services/very-secret` },
    { name: 'Teams', app: 'teams', address: `${at}/teams/very-secret` },
    { name: 'Discord', app: 'discord', address: `${at}/discord/very-secret` },
    { name: 'Google', app: 'googleChat', address: `${at}/google?key=very-secret` },
    { name: 'Jira', app: 'jira', address: at, account, token },
    { name: 'GitHub', app: 'github', address: at, token },
    { name: 'Linear', app: 'linear', address: `${at}/graphql`, token },
    { name: 'Notion', app: 'notion', address: at, token },
  ]
  for (const one of kept)
    expect((await server.send('POST', `${server.v1}/workflows/connections`, one, server.key)).status).toBe(200)
  const text = 'New: {Name}'
  await server.edit(
    base([
      { kind: 'app', app: 'slack', connection: 'chat', fields: { text } },
      { kind: 'app', app: 'teams', connection: 'Teams', fields: { text } },
      { kind: 'app', app: 'discord', connection: 'Discord', fields: { text } },
      { kind: 'app', app: 'googleChat', connection: 'Google', fields: { text } },
      { kind: 'app', app: 'jira', connection: 'Jira', fields: { project: 'OPS', title: 'Call {Name}', text } },
      {
        kind: 'app',
        app: 'github',
        connection: 'GitHub',
        fields: { repository: 'acme/shop', title: 'Call {Name}', labels: 'a, b' },
      },
      { kind: 'app', app: 'linear', connection: 'Linear', fields: { team: 'team-1', title: 'Call {Name}' } },
      { kind: 'app', app: 'notion', connection: 'Notion', fields: { database: 'db-1', title: 'Call {Name}', text } },
    ]),
  )
  expect(await server.attempt()).toMatchObject({ steps: { length: 8 } })
  expect(got).toEqual([])
  await server.press()
  await soon(() => got.length).toBe(8)
  const sent = Object.fromEntries(got.map(({ url, headers, body }) => [url, { headers, body: JSON.parse(body) }]))
  expect(sent).toMatchObject({
    '/services/very-secret': { body: { text: 'New: Ada' } },
    '/teams/very-secret': {
      body: { type: 'message', attachments: [{ content: { body: [{ type: 'TextBlock', text: 'New: Ada' }] } }] },
    },
    '/discord/very-secret': { body: { content: 'New: Ada', allowed_mentions: { parse: [] } } },
    '/google?key=very-secret': { body: { text: 'New: Ada' } },
    '/rest/api/3/issue': {
      headers: { authorization: `Basic ${btoa(`${account}:${token}`)}` },
      body: { fields: { project: { key: 'OPS' }, issuetype: { name: 'Task' }, summary: 'Call Ada' } },
    },
    '/repos/acme/shop/issues': {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      body: { title: 'Call Ada', labels: ['a', 'b'] },
    },
    '/graphql': {
      headers: { authorization: token },
      body: { variables: { input: { teamId: 'team-1', title: 'Call Ada' } } },
    },
    '/v1/pages': {
      headers: { authorization: `Bearer ${token}`, 'notion-version': '2026-12-01' },
      body: {
        parent: { data_source_id: 'db-1' },
        properties: { title: { title: [{ text: { content: 'Call Ada' } }] } },
      },
    },
  })
  const everything = JSON.stringify([
    await server.send('GET', server.path),
    await server.send('GET', `${server.path}/history`),
    await server.send('GET', `${server.path}/runs`),
    await server.send('GET', `${server.path}/secrets`),
    await server.send('GET', `${server.path}/file`),
    await server.send('GET', server.v1, undefined, server.key),
    await server.send('GET', `${server.v1}/workflows/connections`, undefined, server.key),
  ])
  expect(everything).not.toMatch(/secret"|very-secret|top-secret|bot@example/)
})
test('a connection that is missing, for another service or not allowed says so without its address', async () => {
  const { host } = await listen({ status: 200, body: '{"errors":[{"message":"No such team"}]}' })
  const server = await setUp({ sendTo: [host] })
  const step = (app: string, connection: string, fields: object) => ({ kind: 'app', app, connection, fields })
  for (const one of [
    { name: 'Far', app: 'slack', address: 'https://hooks.example.com/very-secret' },
    { name: 'Lin', app: 'linear', address: `http://${host}`, token: 'top-secret' },
  ])
    await server.send('POST', `${server.path}/connections`, one)
  await server.edit(
    base([
      step('slack', 'Nope', { text: 'x' }),
      step('slack', 'Lin', { text: 'x' }),
      step('slack', 'Far', { text: 'x' }),
      step('linear', 'Lin', { team: 't', title: 'x' }),
    ]),
  )
  await server.press()
  await soon(async () => (await server.runs())[0]).toMatchObject({
    steps: [
      { problem: 'There is no connection called Nope in this base' },
      { problem: 'The connection Lin is for Linear, not Slack' },
      { problem: 'This server does not send to hooks.example.com. Its owner can allow that with SEND_TO' },
      { problem: `${host}: No such team` },
    ],
  })
  await server.invite('ben', 'commenter')
  const mine = { name: 'Mine', app: 'slack', address: 'https://x.example.com' }
  expect((await server.send('POST', `${server.path}/connections`, mine, 'ben')).status).toBe(403)
  expect((await server.send('POST', `${server.path}/connections/remove`, { name: 'Far' }, 'ben')).status).toBe(403)
  expect(
    (await server.send('POST', `${server.v1}/workflows/connections/remove`, { name: 'far' }, server.key)).status,
  ).toBe(200)
  expect((await server.send('GET', `${server.path}/secrets`)).body.connections).toMatchObject([{ name: 'Lin' }])
})

const script = (code: string) => ({ id: 's_js', kind: 'script', input: { name: '{Name}', deal: '{Deal}' }, code })
const writeOutput = { kind: 'add', table: 'Log', values: { Text: '{s_js.output.says}' } }
test('a script turns values into others for the steps after it', async () => {
  const server = await setUp()
  await server.edit(base([script('output = {says: input.name + " " + input.deal * 2}'), writeOutput]))
  expect(await server.attempt()).toMatchObject({
    steps: [{ shows: [{ did: 'gave', output: { says: 'Ada 10' } }] }, { shows: [{ values: { Text: 'Ada 10' } }] }],
  })
  expect(await server.log()).toEqual([])
  expect(await server.press()).toMatchObject({ problem: null })
  expect(await server.log()).toEqual(['Ada 10'])
  await server.edit({ edit: 'changeWorkflow', workflow: 'W', steps: [script('const a = 1\n\nnothere()'), writeOutput] })
  expect(await server.press()).toMatchObject({
    problem: "The script did not work: Line 3: ReferenceError: 'nothere' is not defined",
  })
  expect(await server.log()).toEqual(['Ada 10'])
  await server.invite('ben', 'viewer')
  const asked = { scripts: [{ code: 'output = 1', input: {} }] }
  expect((await server.send('POST', `${server.path}/scripts`, asked, 'ben')).status).toBe(403)
  expect((await server.send('POST', `${server.path}/scripts`, asked)).body).toEqual({ answers: [{ output: 1 }] })
})
test('runs with scripts go one after another, and one that the server did not finish goes on after a restart', async () => {
  const server = await setUp()
  const log = { kind: 'add', table: 'Log', values: { Text: '{s_js.output}' } }
  await server.edit(base([script('output = "Hi " + input.name'), log], { when: 'added' }))
  const add = (name: string): RawEdit => ({
    edit: 'addRecords',
    table: 'People',
    records: [{ id: `r_${name}`, values: { Name: name } }],
  })
  await server.edit(add('Bo'))
  await server.edit(add('Cy'))
  await server.edit(add('Gone'), {
    edit: 'addTable',
    id: 't_more',
    name: 'More',
    fields: [{ name: 'Name', kind: 'text' }],
  })
  await server.edit({ edit: 'deleteRecords', table: 'People', records: ['r_Gone'] })
  server.stop()
  server.restart()
  server.clock.pass(0)
  await soon(server.log).toEqual(['Hi Bo', 'Hi Cy'])
  await soon(async () => (await server.runs())[0]).toMatchObject({ problem: 'The records were deleted before it ran' })
  server.stop()
  server.restart()
  server.clock.pass(0)
  expect(await server.runs()).toHaveLength(3)
  expect(await server.log()).toHaveLength(2)
})
test('a script has no way out and cannot hold up the server, however it goes about it', async () => {
  const scripts = new Scripts()
  closing.push(() => scripts.close())
  const run = (code: string, input = {}) => scripts.run({ code, input })
  expect(
    await run(
      'output = ["fetch","process","require","std","os","setTimeout","XMLHttpRequest","WebAssembly"].filter((n) => n in globalThis)',
    ),
  ).toEqual({ output: [] })
  expect(await run('import("node:fs").then((m) => { output = "in" }, () => { output = "out" })')).toEqual({
    output: 'out',
  })
  expect(await run('output = this.constructor.constructor("return typeof process")()')).toEqual({ output: 'undefined' })
  expect(await run('globalThis.left = 1; Array.prototype.map = null; output = 1')).toEqual({ output: 1 })
  expect(await run('output = [typeof left, typeof [].map]')).toEqual({ output: ['undefined', 'function'] })

  let longest = 0,
    last = performance.now()
  const ticking = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }, 5)
  closing.push(() => clearInterval(ticking))
  const slow = /took longer than a second/
  expect(await run('while (true) {}')).toEqual({ problem: expect.stringMatching(slow) })
  expect(await run('/^(a+)+$/.test("a".repeat(40) + "b")')).toEqual({ problem: expect.stringMatching(slow) })
  expect(await run('[].indexOf.call({length: 2 ** 53 - 1}, 1)')).toEqual({ problem: expect.stringMatching(slow) })
  // Whichever limit it meets first.
  expect(await run('const again = () => Promise.resolve().then(again); again()')).toHaveProperty('problem')
  // Each of them took a second somewhere else.
  expect(longest).toBeLessThan(900)
  expect(await run('const a = []; for (;;) a.push(new Array(10_000).fill(a.length))')).toHaveProperty('problem')
  expect(await run('const f = () => f(); f()')).toEqual({ problem: expect.stringMatching(/^Line 1: .*stack/) })
  expect(await run('output = "x".repeat(200_000)')).toEqual({ problem: 'The output is larger than 100 kB' })
  expect(await run('output = {}; output.me = output')).toHaveProperty('problem')
  expect(await run('(async () => {\n  await null\n  throw new Error("lost")\n})()')).toEqual({
    problem: 'Line 3: Error: lost',
  })
  expect(await run('(async () => { output = await Promise.resolve(3) })()')).toEqual({ output: 3 })
  expect(await run('new Promise(() => {})')).toEqual({ problem: 'It waits for something that never comes' })
  expect(await run('let a = ;')).toEqual({ problem: expect.stringMatching(/^Line 1: SyntaxError/) })
  expect(await run('output = input.a', { a: '</script>\u2028`' })).toEqual({ output: '</script>\u2028`' })
}, 30_000)
test('all scripts of one run together have a limit', async () => {
  const scripts = new Scripts(),
    answers = new Answers(scripts)
  closing.push(() => scripts.close())
  const wants = Array.from({ length: 9 }, (_, at) => ({ code: `/* ${at} */ while (true) {}`, input: null }))
  await answers.find(wants)
  expect(answers.answer(wants[8] ?? { code: '', input: null })).toEqual({
    problem: 'The scripts of one run take at most 5 seconds together',
  })
}, 30_000)

test('a program hears what changed, signed, in order and again after a failure', async () => {
  const { got, host } = await listen(500)
  const server = await setUp({ sendTo: [host] })
  const added = await server.send(
    'POST',
    `${server.v1}/change-webhooks`,
    { address: `http://${host}/in/very-secret` },
    server.key,
  )
  const secret = String(added.body.secret)
  expect(secret).toMatch(/^whsec_/)
  await server.edit(setDeal(6))
  await server.edit(setDeal(7))
  server.clock.pass(0)
  await soon(async () => (await hooks()).at(0)).toMatchObject({ waiting: 2, problem: `${host} answered 500` })
  expect(got).toHaveLength(1)
  async function hooks() {
    return (await server.send('GET', `${server.v1}/change-webhooks`, undefined, server.key)).body
      .hooks as readonly Said[]
  }
  expect(JSON.stringify(await hooks())).not.toMatch(/very-secret|whsec_/)
  server.stop()
  server.restart()
  server.clock.pass(10_000)
  await soon(() => got.length).toBe(3)
  const bodies = got.map(({ body }) => JSON.parse(body))
  expect(bodies[1]).toMatchObject({
    base: server.id,
    by: { name: 'ann' },
    says: 'Test',
    changes: [
      { kind: 'changed', table: { name: 'People' }, record: { id: 'r_ada', name: 'Ada' }, values: { Deal: 6 } },
    ],
  })
  expect(bodies.map(({ changes }) => changes[0].values.Deal)).toEqual([6, 6, 7])
  const id = got.map(({ headers }) => String(headers['webhook-id']))
  expect([id[0] === id[1], id[1] === id[2]]).toEqual([true, false])
  for (const { headers, body } of got)
    expect(headers['webhook-signature']).toBe(
      signatureOf(secret, String(headers['webhook-id']), String(headers['webhook-timestamp']), body),
    )
  await soon(async () => (await hooks()).at(0)).toMatchObject({ waiting: 0 })
})
test('the signature is the one of the standard', () => {
  // From https://github.com/standard-webhooks/standard-webhooks, the test of its libraries.
  expect(
    signatureOf(
      'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
      'msg_p5jXN8AQM9LWM0D4loKWxJek',
      '1614265330',
      '{"test": 2432232314}',
    ),
  ).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=')
})
test('only editors have changes sent out, to hosts that are allowed, of the table and kinds they chose', async () => {
  const { got, host } = await listen()
  const server = await setUp({ sendTo: [host] }),
    address = `http://${host}/in`
  await server.invite('ben', 'editor')
  await server.invite('cy', 'commenter')
  const key = async (who: string) =>
    `Bearer ${String((await server.send('POST', '/api/keys', { name: 'Claude', edits: true }, who)).body.key)}`
  const add = (body: object, who: string) => server.send('POST', `${server.v1}/change-webhooks`, body, who)
  expect((await add({ address }, await key('cy'))).status).toBe(403)
  expect((await add({ address: 'http://127.0.0.1:1/x' }, server.key)).body).toMatchObject({
    message: 'This server does not send to 127.0.0.1:1. Its owner can allow that with SEND_TO',
  })
  const { hook } = (await add({ address, table: 'Log', kinds: ['added'] }, await key('ben'))).body
  await server.edit(setDeal(6))
  await server.edit({ edit: 'addRecords', table: 'Log', records: [{ values: { Text: 'One' } }] })
  server.clock.pass(0)
  await soon(() => got.length).toBe(1)
  expect(JSON.parse(got[0]?.body ?? '')).toMatchObject({ changes: [{ kind: 'added', values: { Text: 'One' } }] })

  const { people } = (await server.send('GET', `${server.path}/people`)).body as {
    people: { id: string; name: string }[]
  }
  const ben = people.find(({ name }) => name === 'ben')?.id ?? ''
  expect((await server.send('DELETE', `${server.path}/members/${ben}`)).status).toBe(200)
  await server.edit({ edit: 'addRecords', table: 'Log', records: [{ values: { Text: 'Two' } }] })
  server.clock.pass(0)
  await soon(async () => (await server.send('GET', `${server.path}/change-hooks`)).body.hooks).toMatchObject([
    { hook, stopped: 'Whoever added this may no longer have the changes of this base' },
  ])
  expect(got).toHaveLength(1)
  expect((await server.send('POST', `${server.path}/change-hooks/remove`, { hook })).status).toBe(200)
  expect((await server.send('GET', `${server.path}/change-hooks`)).body).toEqual({ hooks: [] })
})
test('a program that fails for long, or wants no more, is left alone', async () => {
  const { got, host } = await listen(410, ...Array.from({ length: 20 }, () => 503))
  const server = await setUp({ sendTo: [host] })
  const add = () => server.send('POST', `${server.v1}/change-webhooks`, { address: `http://${host}` }, server.key)
  const stopped = async () =>
    ((await server.send('GET', `${server.path}/change-hooks`)).body.hooks as readonly Said[]).map((one) => one.stopped)
  await add()
  await server.edit(setDeal(6))
  server.clock.pass(0)
  await soon(stopped).toEqual([`${host} answered 410`])
  await add()
  await server.edit(setDeal(7))
  for (let tries = 1; tries <= 7; tries++) {
    server.clock.pass(24 * hour)
    await soon(() => got.length).toBe(1 + tries)
    await soon(async () => {
      const [, hook] = (await server.send('GET', `${server.path}/change-hooks`)).body.hooks as readonly Said[]
      return hook?.again === undefined ? hook?.stopped : Date.parse(String(hook.again)) > server.clock.now()
    }).toBeTruthy()
  }
  expect((await stopped())[1]).toBe(`${host} answered 503, 7 times in a row`)
  await server.edit(setDeal(8))
  server.clock.pass(24 * hour)
  expect(got).toHaveLength(8)
})
