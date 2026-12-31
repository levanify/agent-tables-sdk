/**
 * What the tests in this folder share. They hold what somebody outside sees: over HTTP, over MCP, at a receiver of
 * messages, and in the tables once everything has closed. So they run unchanged on a server that is built differently.
 * This is the only file here that knows how the product is started.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { type AddressInfo, createServer as createSocket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Pretender } from '@agent-access/client/testing'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, vi } from 'vitest'
import { crew } from '../crew.ts'
import { openStore, type Settings } from '../index.ts'
import { closing, newStore, serve, TestClock } from '../test-server.ts'

export { closing }

// A program makes its database and starts again many times here, which takes a busy computer long.
vi.setConfig({ hookTimeout: 180_000, testTimeout: 180_000 })
/** For what all tests of a file use: it gives that and what ends it, where a test would end it after itself. */
export async function forAll<T>(start: () => Promise<T>): Promise<readonly [T, () => Promise<void>]> {
  const started = await start(),
    ends = closing.splice(0)
  return [
    started,
    async () => {
      for (const end of ends.reverse()) await end()
    },
  ]
}
export const second = 1_000,
  minute = 60 * second,
  hour = 60 * minute,
  day = 24 * hour
/** What the server says is whatever it is, and the tests look at it. */
export type Answer = ReturnType<typeof JSON.parse>
export interface Reply {
  readonly status: number
  readonly body: Answer
}
export type Fetch = (path: string, init?: RequestInit) => Promise<Response>
export const replyOf = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: await response.json(),
})
export const sleep = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds))
/** Asks and reads JSON, with these headers each time. */
const asking =
  (fetch: Fetch, headers: Record<string, string>) => async (method: string, path: string, body?: unknown) =>
    replyOf(
      await fetch(path, {
        method,
        headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
export type Ask = ReturnType<typeof asking>

/** Calls tools with a client that is not ours. */
export async function connect(fetch: Fetch, origin: string, token: string) {
  const client = new Client({ name: 'crash tests', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      fetch: (url, init) => fetch(new URL(url).pathname, init as RequestInit),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  closing.push(() => client.close().catch(() => undefined))
  return async (name: string, args: object): Promise<Answer> => {
    const result: Answer = await client.callTool({ name, arguments: args as Record<string, unknown> })
    return result.structuredContent ?? result
  }
}

export const origin = 'http://localhost:4500'
type Company = Partial<
  Pick<Settings, 'sendTo' | 'ai' | 'aiPerDay' | 'mail' | 'checkEvery' | 'proxies' | 'fileLimits' | 'maps'>
>
/** A server in this process, for a company with several people. Its time stands still until a test moves it. */
export async function company(settings: Company = {}) {
  const database = await newStore(),
    team = crew(origin),
    clock = new TestClock(),
    there = new Map<string, Pretender>()
  const open = () => serve({ ...settings, people: team.people, database, origin, clock, secret: 'x'.repeat(40) })
  let tables = await open()
  const fetch: Fetch = async (path, init) => tables.app.fetch(new Request(new URL(path, origin), init))
  const enter = (name: string): Pretender => {
    const who = there.get(name) ?? team.join(name)
    there.set(name, who)
    return who
  }
  enter('ann')
  return {
    ...{ team, clock, fetch, enter, database },
    cookie: (name: string) => enter(name).cookie,
    page: (name = 'ann') => asking(fetch, { Cookie: enter(name).cookie, Origin: origin }),
    /** What an agent sends that acts for this person. */
    key: (name = 'ann', mayEdit = true, mayPublish = mayEdit) => team.agent(enter(name), mayEdit, mayPublish),
    program: (key: string) => asking(fetch, { Authorization: `Bearer ${key}` }),
    share: async (base: string, name: string, role: string | null, by = 'ann') => {
      const status = await team.share({ request: fetch }, enter(by).cookie, base, enter(name), role)
      if (status !== 200) throw new Error(`Sharing: ${status}`)
    },
    stop: () => tables.close(),
    start: async () => {
      tables = await open()
    },
  }
}

const app = resolve(import.meta.dirname, '../../../../app'),
  ownerKey = 'only the crash tests have this'
async function freePort(): Promise<number> {
  const server = createSocket().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  server.close()
  return port
}
/** Moves the clock of a program ahead, so that nobody waits for what is due in an hour. */
const ahead = (milliseconds: number) =>
  `data:text/javascript,${encodeURIComponent(`
  const Real = Date, now = Real.now.bind(Real)
  Real.now = () => now() + ${milliseconds}
  globalThis.Date = new Proxy(Real, {
    construct: (of, given, made) => Reflect.construct(of, given.length === 0 ? [Real.now()] : given, made),
  })`)}`

const folders = new Set<string>(),
  children = new Set<ReturnType<typeof spawn>>()
/** Leaves nothing behind, also where a test was given up while a program was starting. */
const tidy = () => {
  for (const child of children) child.kill('SIGKILL')
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
}
afterAll(tidy)
process.once('exit', tidy)

/** The app as a program of its own, on one folder and one address. Everything it had in memory ends with it. */
export class Program {
  readonly #folder: string
  readonly #port: number
  readonly #settings: Readonly<Record<string, string>>
  readonly origin: string
  #child: ReturnType<typeof spawn> | undefined
  #said = ''
  #ended: Promise<{ readonly code: number | null; readonly signal: string | null }> | undefined
  #cookie = ''
  /** What an agent of the owner sends. */
  key = ''
  private constructor(folder: string, port: number, settings: Readonly<Record<string, string>>) {
    this.#folder = folder
    this.#port = port
    this.#settings = settings
    this.origin = `http://localhost:${port}`
  }
  /** Making an empty database takes a second or more, so a file of tests shares one program. */
  static async start(settings: Readonly<Record<string, string>> = {}): Promise<Program> {
    const folder = mkdtempSync(join(tmpdir(), 'agent-tables-crash-'))
    folders.add(folder)
    const program = new Program(folder, await freePort(), settings)
    closing.push(() => program.kill())
    await program.again()
    const signedIn = await program.fetch('/access/signin', {
      ...{ method: 'POST', redirect: 'manual', headers: { Origin: program.origin } },
      body: new URLSearchParams({ key: ownerKey, return: '/' }),
    })
    program.#cookie = signedIn.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ')
    program.key = (await program.page('GET', '/api/connecting')).body.key
    return program
  }
  /** Starts it on what it left behind, with its clock ahead by this much. */
  async again(milliseconds = 0, settings: Readonly<Record<string, string>> = {}): Promise<void> {
    const { PATH = '', HOME = '' } = process.env
    this.#said = ''
    const child = spawn(
      process.execPath,
      [...(milliseconds === 0 ? [] : ['--import', ahead(milliseconds)]), 'src/main.ts'],
      {
        cwd: app,
        env: {
          ...{ PATH, HOME, NODE_ENV: 'production', PORT: String(this.#port), OWNER_KEY: ownerKey },
          ...{ DATABASE: join(this.#folder, 'tables.db'), ...this.#settings, ...settings },
        },
      },
    )
    this.#child = child
    children.add(child)
    this.#ended = once(child, 'exit').then(([code, signal]) => ({ code, signal }))
    const isUp = new Promise<void>((up) => {
      for (const stream of [child.stdout, child.stderr])
        stream?.on('data', (data) => {
          this.#said += String(data)
          if (this.#said.includes(`Agent Tables is at ${this.origin}`)) up()
        })
    })
    if ((await Promise.race([this.#ended, isUp])) !== undefined) throw new Error(`It did not start: ${this.#said}`)
  }
  readonly fetch: Fetch = (path, init) => fetch(new URL(path, this.origin), init)
  /** Asks as the page of the owner does. */
  page(method: string, path: string, body?: unknown): Promise<Reply> {
    return asking(this.fetch, { Cookie: this.#cookie, Origin: this.origin })(method, path, body)
  }
  /** Asks as an agent of the owner does. */
  agent(method: string, path: string, body?: unknown): Promise<Reply> {
    return asking(this.fetch, { Authorization: `Bearer ${this.key}` })(method, path, body)
  }
  get cookie(): string {
    return this.#cookie
  }
  /** What it wrote since it was started last. */
  get said(): string {
    return this.#said
  }
  /** Ends it as a crash does. Nothing of it runs any more after this. */
  async kill(): Promise<void> {
    this.#child?.kill('SIGKILL')
    await this.#ended
  }
  /** Ends it as a container does. */
  async stop(signal: 'SIGTERM' | 'SIGINT' = 'SIGTERM') {
    const began = performance.now()
    this.#child?.kill(signal)
    const ended = await this.#ended
    return { ...ended, took: performance.now() - began }
  }
  /** Reads its tables. Only once it has ended, for the folder is for one process. */
  async rows(text: string, values: readonly string[] = []): Promise<readonly Answer[]> {
    const database = await openStore({ url: join(this.#folder, 'tables.db') })
    try {
      return await database.all(text, [...values])
    } finally {
      await database.close()
    }
  }
}

export interface Got {
  readonly url: string
  readonly headers: IncomingHttpHeaders
  readonly body: string
}
/** What a receiver does with one request: it answers with a status, or with more, or not until it is told to. */
export type Reaction = number | 'waits' | { readonly status?: number; readonly body: string; readonly type?: string }
/** Another server that messages go to. `react` gets the request and how many came before it. */
export async function receiver(react: (got: Got, before: number) => Reaction = () => 200) {
  const got: Got[] = [],
    waiting = new Set<ServerResponse>()
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => {
      body += part
    })
    request.on('end', () => {
      const one = { url: request.url ?? '', headers: request.headers, body },
        reaction = react(one, got.length)
      got.push(one)
      if (reaction === 'waits') {
        waiting.add(response)
        response.on('close', () => waiting.delete(response))
        return
      }
      const { status = 200, body: text = 'ok', type } = typeof reaction === 'number' ? { status: reaction } : reaction
      response.writeHead(status, type === undefined ? {} : { 'Content-Type': type })
      response.end(text)
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  closing.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return {
    got,
    host: `127.0.0.1:${(server.address() as AddressInfo).port}`,
    /** How many wait for an answer now. */
    waiting: () => waiting.size,
    /** Answers all that wait. */
    release: (status = 200) => {
      for (const response of waiting) response.writeHead(status).end('ok')
    },
  }
}

export interface Heard {
  /** The kind of the event, or "comment" for a line that only keeps the connection open. */
  readonly kind: string
  readonly id: string | undefined
  readonly data: Answer
}
/** Reads the events of a line until it ends. */
export function listenTo(response: Response) {
  const heard: Heard[] = [],
    reader = response.body?.getReader()
  let isOver = false
  const ended = (async () => {
    let rest = ''
    const decoder = new TextDecoder()
    try {
      for (;;) {
        const part = await reader?.read()
        if (part === undefined || part.done) break
        rest += decoder.decode(part.value, { stream: true })
        const blocks = rest.split('\n\n')
        rest = blocks.pop() ?? ''
        for (const block of blocks) {
          const data = /^data: ?(.*)$/m.exec(block)?.[1],
            said = data === undefined ? { kind: 'comment' } : JSON.parse(data)
          heard.push({ kind: said.kind, id: /^id: ?(.*)$/m.exec(block)?.[1], data: said })
        }
      }
      return 'ended' as const
    } catch {
      return 'cut' as const
    } finally {
      isOver = true
    }
  })()
  return {
    heard,
    ended,
    isOver: () => isOver,
    /** Goes away, as a browser does that is closed. */
    leave: async () => {
      await reader?.cancel()
      await ended
    },
    /** The revisions of the changes, in the order in which they came. */
    revisions: () => heard.flatMap(({ kind, data }) => (kind === 'changed' ? [Number(data.change.revision)] : [])),
    kinds: () => heard.map(({ kind }) => kind),
  }
}

/** People with names and deals, and a log for what workflows write. */
export const people = [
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
  { edit: 'addRecords', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada', Deal: 1 } }] },
]
export const setDeal = (Deal: number, record = 'r_ada') => ({
  edit: 'setValues',
  table: 'People',
  records: [{ id: record, values: { Deal } }],
})
export const addPerson = (Name: string, id?: string) => ({
  edit: 'addRecords',
  table: 'People',
  records: [{ ...(id === undefined ? {} : { id }), values: { Name } }],
})
/** What a page sends. */
export const sent = (changeId: string, baseRevision: number, edits: readonly object[], session = 'session-1') => ({
  ...{ changeId, baseRevision, session, says: 'Test' },
  edits,
})
let count = 0
/** One base, and how a page works on it. */
export async function newBase(ask: Ask, edits: readonly object[] = people) {
  const { id } = (await ask('POST', '/api/bases', { title: 'Sales' })).body,
    path = `/api/bases/${id}`,
    read = async (): Promise<Answer> => (await ask('GET', path)).body
  const edit = async (...edits: readonly object[]): Promise<Answer> => {
    const { revision } = await read(),
      { status, body } = await ask('POST', `${path}/changes`, sent(`change-${++count}-of-these`, revision, edits))
    if (status !== 200) throw new Error(`${status} ${body.message}`)
    return body.change
  }
  await edit(...edits)
  return {
    ...{ id: String(id), path, v1: `/v1/bases/${id}`, read, edit },
    revision: async (): Promise<number> => (await read()).revision,
    deal: async (record = 'r_ada'): Promise<unknown> =>
      (await read()).base.tables.t_people.records[record]?.values.f_deal,
    /** The names in a table, in order of their text. */
    texts: async (table: 't_people' | 't_log' = 't_people'): Promise<readonly string[]> =>
      Object.values((await read()).base.tables[table].records)
        .map((row: Answer) => String(row.values[table === 't_log' ? 'f_text' : 'f_name']))
        .toSorted(),
    runs: async (): Promise<readonly Answer[]> => (await ask('GET', `${path}/runs`)).body.runs,
  }
}
/** A workflow that posts the name of each record to this address, when somebody presses its button. */
export const posts = (name: string, url: string, more: object = {}) => ({
  ...{ edit: 'addWorkflow', table: 'People', id: `w_${name}`, name, when: 'pressed' },
  steps: [{ kind: 'send', url, body: '"{Name}"' }],
  ...more,
})
/**
 * Something that is set off by a change and takes a while: many people come, and forty workflows, one after another,
 * write a line about each of them. A program with its database in itself does all of it in one go, and nobody hears
 * anything before the end.
 */
export const greeting = {
  ...{ workflows: 40, people: 150 },
  setUp: Array.from({ length: 40 }, (_, at) => ({
    ...{ edit: 'addWorkflow', table: 'People', id: `w_g${at}`, name: `Greeting ${at}`, when: 'added' },
    steps: [{ kind: 'add', table: 'Log', values: { Text: `Greeting ${at}` } }],
  })),
  comes: {
    ...{ edit: 'addRecords', table: 'People' },
    records: Array.from({ length: 150 }, (_, at) => ({ id: `r_p${at}`, values: { Name: `P${at}` } })),
  },
}
