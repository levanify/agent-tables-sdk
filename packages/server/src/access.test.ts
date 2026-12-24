import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  edits as allEdits,
  type Base,
  base as baseShape,
  isRefusal,
  type KnownPerson,
  type LiveEvent,
  LocalCopy,
  liveEvent,
  type RawEdit,
  seenBy,
} from '@agent-tables/engine'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, expect, test } from 'vitest'
import { z } from 'zod'
import { actions } from './actions.ts'
import type { Clock } from './clock.ts'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
type App = ReturnType<typeof createTables>['app']
/** What the server says is whatever it is, and the tests look at it. */
type Answer = ReturnType<typeof JSON.parse>
type Reply = { readonly status: number; readonly body: Answer }
let turn = 0

/** Somebody at a page. Everything the server ever tells them is kept. */
class Person {
  readonly heard: string[] = []
  readonly #app: App
  cookie = ''
  constructor(app: App) {
    this.#app = app
  }
  async send(method: string, path: string, body?: unknown): Promise<Reply> {
    const isBytes = body instanceof Uint8Array
    const response = await this.#app.request(path, {
      method,
      headers: {
        Cookie: this.cookie,
        Origin: origin,
        'Content-Type': isBytes ? 'application/octet-stream' : 'application/json',
        ...(isBytes ? { 'X-File-Name': 'plan.txt' } : {}),
      },
      ...(body === undefined ? {} : { body: isBytes ? (body as BodyInit) : JSON.stringify(body) }),
    })
    this.cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? this.cookie
    const text = await response.text()
    this.heard.push(`${method} ${path}: ${text}`)
    try {
      return { status: response.status, body: JSON.parse(text) }
    } catch {
      return { status: response.status, body: text }
    }
  }
  async signUp(name: string, invite?: string): Promise<this> {
    const sent = { name, email: `${name}@example.com`, password: 'long enough 1', invite }
    expect((await this.send('POST', '/api/sign-up', sent)).status).toBe(200)
    return this
  }
  edit(base: string, baseRevision: number, edits: readonly RawEdit[], says = 'Test'): Promise<Reply> {
    const sent = { changeId: `change-${++turn}`, baseRevision, session: `session-${turn}`, says, edits }
    return this.send('POST', `/api/bases/${base}/changes`, sent)
  }
  undo(base: string, undoes: string): Promise<Reply> {
    const sent = { changeId: `undoing-${++turn}`, session: `session-${turn}`, undoes }
    return this.send('POST', `/api/bases/${base}/undo`, sent)
  }
  /** Gives the next event about the base each time, and ends the line at the end of the test. */
  async live(base: string, after: number): Promise<() => Promise<LiveEvent>> {
    const stop = new AbortController()
    const response = await this.#app.request(`/api/bases/${base}/live?after=${after}`, {
      headers: { Cookie: this.cookie },
      signal: stop.signal,
    })
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    closing.push(() => {
      stop.abort()
      void reader.cancel().catch(() => undefined)
    })
    let rest = ''
    return async () => {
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
        if (data === undefined) continue
        this.heard.push(`live: ${data}`)
        const event = liveEvent.parse(JSON.parse(data)) as LiveEvent
        if (event.kind !== 'watching' && event.kind !== 'inbox' && event.kind !== 'ai') return event
      }
    }
  }
}

/** Ann owns a base, and Ben and others have a role in it. */
async function shared(
  role: string,
  edits: readonly (readonly RawEdit[])[],
  more: Partial<Parameters<typeof createTables>[0]> = {},
) {
  // Nothing listens there. What AI is asked shows what it got to read.
  const asked: string[] = []
  const { app, close } = createTables({
    database: ':memory:',
    origin,
    sendTo: ['127.0.0.1:1'],
    ai: async ({ prompt }) => {
      asked.push(prompt)
      return { json: { value: 'Written' } }
    },
    ...more,
  })
  closing.push(close)
  const ann = await new Person(app).signUp('ann')
  const base: string = (await ann.send('POST', '/api/bases', { title: 'Sales' })).body.id
  const invited = async (name: string) => {
    const { invite } = (await ann.send('POST', `/api/bases/${base}/members`, { email: `${name}@example.com`, role }))
      .body
    return new Person(app).signUp(name, new URL(invite).searchParams.get('invite') ?? '')
  }
  const ben = await invited('ben')
  const { members } = (await ann.send('GET', `/api/bases/${base}/members`)).body,
    idOf = (name: string): string => members.find((one: { id: string; name: string }) => one.name === name).id
  let revision = 0
  /** Ann changes something, which has to work. */
  const change = async (list: readonly RawEdit[], says?: string): Promise<Answer> => {
    const reply = await ann.edit(base, revision, withPeople(list, idOf), says)
    expect(reply.body.message ?? '').toBe('')
    revision = reply.body.change.revision
    return reply.body.change
  }
  for (const list of edits) await change(list)
  /** After something else than Ann's edits changed the base. */
  const catchUp = async () => {
    revision = (await ann.send('GET', `/api/bases/${base}`)).body.revision
  }
  const key = async (person: Person) =>
    (await person.send('POST', '/api/keys', { name: 'Helper', edits: true })).body.key as string
  return { app, ann, ben, base, idOf, change, key, invited, asked, catchUp, at: () => revision }
}
const withPeople = (list: readonly RawEdit[], idOf: (name: string) => string): RawEdit[] =>
  JSON.parse(
    JSON.stringify(list)
      .replaceAll(/"@(ann|ben)"/g, (_all, name: string) => JSON.stringify(idOf(name)))
      .replaceAll(/<@@(ann|ben)>/g, (_all, name: string) => `<@${idOf(name)}>`),
  )

async function agent(app: App, key: string) {
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      fetch: (input, init) => Promise.resolve(app.request(input instanceof URL ? input.href : input, init)),
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    }),
  )
  closing.push(() => void client.close())
  return async (name: string, given: object): Promise<string> =>
    JSON.stringify(await client.callTool({ name, arguments: given as Record<string, unknown> }))
}

/** This word is in everything that Ben may not see, and in nothing else. Hidden IDs have it too. */
const secret = /zebra/i
/** What is around the word, if it is there. */
const leakIn = (text: string): string => /.{0,90}zebra.{0,60}/i.exec(text)?.[0] ?? 'nothing'
const tables: RawEdit[] = [
  {
    edit: 'addTable',
    id: 't_deals',
    name: 'Deals',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_who', name: 'Who', kind: 'person' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Won'] },
      { id: 'f_files', name: 'Papers', kind: 'files' },
      { id: 'f_zebra', name: 'Zebra note', kind: 'text' },
      { id: 'f_zebraFiles', name: 'Zebra papers', kind: 'files' },
    ],
  },
  { edit: 'addTable', id: 't_zebra', name: 'Zebra pay', fields: [{ id: 'f_pay', name: 'Name', kind: 'text' }] },
  { edit: 'addTable', id: 't_tasks', name: 'Tasks', fields: [{ id: 'f_task', name: 'Name', kind: 'text' }] },
  { edit: 'addField', table: 'Tasks', field: { id: 'f_deal', name: 'Deal', kind: 'link', table: 'Deals' } },
  {
    edit: 'addField',
    table: 'Deals',
    field: { id: 'f_zebraPay', name: 'Zebra link', kind: 'link', table: 'Zebra pay' },
  },
]
const records: RawEdit[] = [
  { edit: 'addRecords', table: 'Zebra pay', records: [{ id: 'r_zebraPay', values: { Name: 'zebra wage' } }] },
  {
    edit: 'addRecords',
    table: 'Deals',
    records: [
      {
        id: 'r_one',
        values: { Name: 'One', Who: '@ben', Stage: 'Lead', 'Zebra note': 'zebra one', 'Zebra link': ['r_zebraPay'] },
      },
      { id: 'r_zebraTwo', values: { Name: 'zebra two', Who: '@ann', 'Zebra note': 'zebra two' } },
      { id: 'r_three', values: { Name: 'Three', Who: '@ben' } },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Tasks',
    records: [{ id: 'r_call', values: { Name: 'Call', Deal: ['r_one', 'r_zebraTwo'] } }],
  },
  { edit: 'addComment', table: 'Deals', record: 'r_one', text: 'Hello' },
  { edit: 'addComment', table: 'Deals', record: 'r_zebraTwo', text: 'zebra comment' },
]
const screens: RawEdit[] = [
  { edit: 'addView', id: 'v_zebra', table: 'Deals', name: 'Zebra view', sorts: [{ field: 'Zebra note', down: false }] },
  { edit: 'addView', id: 'v_plain', table: 'Deals', name: 'Plain', kind: 'grid', hidden: ['Zebra note'] },
  { edit: 'addView', id: 'v_zebraMine', table: 'Tasks', name: 'Zebra mine', personal: true },
  {
    edit: 'addForm',
    id: 'm_zebra',
    table: 'Zebra pay',
    name: 'Zebra form',
    open: true,
    questions: [{ field: 'Name' }],
  },
  { edit: 'addTemplate', table: 'Deals', name: 'Zebra template', values: { 'Zebra note': 'zebra' } },
  {
    edit: 'addWorkflow',
    id: 'w_zebra',
    table: 'Deals',
    name: 'Zebra flow',
    on: true,
    when: 'changed',
    steps: [{ kind: 'set', values: { 'Zebra note': { value: 'zebra flow' } } }],
  },
  {
    edit: 'addWorkflow',
    id: 'w_open',
    table: 'Deals',
    name: 'Win it',
    on: true,
    when: 'pressed',
    steps: [{ kind: 'set', values: { Stage: { value: 'Won' } } }],
  },
  {
    edit: 'addWorkflow',
    id: 'w_zebraPress',
    table: 'Deals',
    name: 'Zebra press',
    on: true,
    when: 'pressed',
    steps: [{ kind: 'set', values: { 'Zebra note': { value: 'zebra pressed' } } }],
  },
  { edit: 'addForm', id: 'm_open', table: 'Deals', name: 'Ask', open: true, questions: [{ field: 'Name' }] },
  // Fields that hold or find what is hidden.
  ...[
    { id: 'f_from', name: 'From', kind: 'date' },
    { id: 'f_until', name: 'Until', kind: 'date' },
    { id: 'f_zebraEnd', name: 'Zebra end', kind: 'date' },
    { id: 'f_sum', name: 'Sum', kind: 'text', ai: { prompt: 'Sum up {Name}', when: 'hand' } },
    { id: 'f_zebraSum', name: 'Zebra sum', kind: 'text', ai: { prompt: 'Sum up {Zebra note}', when: 'hand' } },
  ].map((field) => ({ edit: 'addField', table: 'Deals', field })),
  ...[
    {
      id: 'f_like',
      name: 'Like',
      kind: 'match',
      table: 'Deals',
      pairs: [{ here: 'Name', there: 'Name' }],
      field: 'Name',
    },
    {
      id: 'f_zebraLike',
      name: 'Zebra like',
      kind: 'match',
      table: 'Deals',
      pairs: [{ here: 'Name', there: 'Zebra note' }],
      field: 'Name',
    },
    { id: 'f_zebraDeals', name: 'Zebra deals', kind: 'text', ai: { prompt: 'Tell about {Deal}', when: 'hand' } },
  ].map((field) => ({ edit: 'addField', table: 'Tasks', field })),
  { edit: 'addView', id: 'v_plan', table: 'Deals', name: 'Plan', kind: 'gantt', start: 'From', end: 'Until' },
  {
    edit: 'addView',
    id: 'v_zebraPlan',
    table: 'Deals',
    name: 'Zebra times',
    kind: 'gantt',
    start: 'From',
    end: 'Zebra end',
  },
  { edit: 'addBaseline', table: 'Deals', view: 'Plan', name: 'Agreed' },
  { edit: 'addBaseline', table: 'Deals', view: 'Zebra times', name: 'Zebra plan' },
  {
    edit: 'addView',
    id: 'v_zebraChart',
    table: 'Deals',
    name: 'Zebra chart',
    kind: 'chart',
    chart: { kind: 'bars', by: 'Zebra note', measure: { how: 'count' } },
  },
  {
    edit: 'addView',
    id: 'v_chart',
    table: 'Deals',
    name: 'Stages',
    kind: 'chart',
    chart: { kind: 'bars', by: 'Stage', measure: { how: 'count' } },
  },
  { edit: 'setApp', name: 'Desk', opens: true },
  {
    edit: 'addDashboard',
    id: 'd_zebra',
    name: 'Zebra page',
    group: 'Zebras',
    widgets: [{ title: 'Pay', kind: 'number', table: 'Zebra pay' }],
  },
  {
    edit: 'addDashboard',
    id: 'd_desk',
    name: 'Desk',
    widgets: [
      {
        title: 'Deals',
        kind: 'review',
        table: 'Deals',
        fields: ['Name', { field: 'Stage', edits: true }, { field: 'Zebra note', edits: true }],
        buttons: [
          { label: 'Win', values: { Stage: 'Won' } },
          { label: 'Zebra it', values: { 'Zebra note': 'zebra said' } },
        ],
      },
      {
        title: 'Zebra deals',
        kind: 'review',
        table: 'Deals',
        filter: { rules: [{ field: 'Zebra note', test: 'filled' }] },
        fields: ['Name'],
      },
      { title: 'After the zebra', kind: 'list', table: 'Tasks', follows: { widget: 'Zebra deals' } },
      { title: 'Tasks', kind: 'list', table: 'Tasks', follows: { widget: 'Deals' }, fields: ['Name', 'Zebra like'] },
      { title: 'Win it', kind: 'button', does: { kind: 'run', workflow: 'Win it' }, follows: { widget: 'Deals' } },
      {
        title: 'Zebra run',
        kind: 'button',
        does: { kind: 'run', workflow: 'Zebra press' },
        follows: { widget: 'Deals' },
      },
      { title: 'Zebra go', kind: 'button', does: { kind: 'page', page: 'Zebra page' } },
      { title: 'Zebra add', kind: 'button', does: { kind: 'add', table: 'Deals', values: { 'Zebra note': 'zebra' } } },
      { title: 'New deal', kind: 'form', table: 'Deals', fields: ['Name', 'Stage'] },
      { title: 'New zebra', kind: 'form', table: 'Deals', fields: ['Name', 'Zebra note'] },
    ],
  },
]
const rules: RawEdit[] = [
  {
    edit: 'setAccess',
    table: 'Deals',
    records: { below: 'owner', by: ['Who', 'maker'] },
    fields: { 'Zebra note': { see: 'owner' }, 'Zebra papers': { see: 'owner' }, 'Zebra end': { see: 'owner' } },
  },
  { edit: 'setAccess', table: 'Zebra pay', see: 'owner' },
]
const setDeal = (id: string, values: object): RawEdit => ({
  edit: 'setValues',
  table: 'Deals',
  records: [{ id, values }],
})
async function withSecrets(more: Parameters<typeof shared>[2] = {}) {
  const all = await shared('editor', [tables, records, screens, rules], more),
    { app, ann, ben, base, change, key, catchUp } = all
  const addFile = async (person: Person, text: string) =>
    (await person.send('POST', `/api/bases/${base}/files`, new TextEncoder().encode(text))).body.file
  const hidden = await addFile(ann, 'zebra file'),
    shown = await addFile(ann, 'open file')
  await change(
    [
      setDeal('r_one', { 'Zebra papers': [hidden], Papers: [shown] }),
      { edit: 'addRecords', table: 'Deals', records: [{ id: 'r_gone', values: { Name: 'Gone', Who: '@ben' } }] },
    ],
    'Add zebra papers',
  )
  await change([
    { edit: 'addRecords', table: 'Zebra pay', records: [{ id: 'r_zebraGone', values: { Name: 'zebra gone' } }] },
  ])
  await change(
    [
      { edit: 'deleteRecords', table: 'Zebra pay', records: ['r_zebraGone'] },
      { edit: 'deleteRecords', table: 'Deals', records: ['r_gone'] },
    ],
    'Clear up the zebra',
  )
  await change([{ edit: 'deleteRecords', table: 'Zebra pay', records: ['r_zebraPay'] }], 'Zebra pay is done')
  await change([{ edit: 'addRecords', table: 'Zebra pay', records: [{ id: 'r_zebraPay', values: { Name: 'zebra' } }] }])
  // What stands beside the base itself.
  const beside = async (path: string, sent: object): Promise<Answer> => {
    const { status, body } = await ann.send('POST', path, sent)
    expect(body.message ?? '', path).toBe('')
    expect(status).toBe(200)
    return body
  }
  const own = `/api/bases/${base}`,
    host = '127.0.0.1:1'
  await beside(`${own}/secrets`, { host, name: 'X-Zebra', value: 'zebra' })
  await beside(`${own}/connections`, { name: 'Zebra channel', app: 'slack', address: `http://${host}/zebra` })
  await beside(`${own}/form-passwords`, { form: 'm_zebra', password: 'zebra word' })
  const hooks = await app.request(`/v1/bases/${base}/change-webhooks`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await key(ann)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: `http://${host}/zebra` }),
  })
  expect(hooks.status).toBe(200)
  const links = [
    await beside(`${own}/links`, { table: 'Deals', view: 'v_plain', csv: true }),
    await beside(`${own}/links`, { table: 'Deals', view: 'v_zebra' }),
  ]
  const elsewhere: string = (await beside('/api/bases', { title: 'Zebra office' })).id
  const stock: RawEdit = {
    edit: 'addTable',
    id: 't_zebraStock',
    name: 'Zebra stock',
    fields: [{ name: 'Part', kind: 'text' }],
  }
  expect((await ann.edit(elsewhere, 0, [stock])).status).toBe(200)
  const { table: synced } = await beside(`${own}/syncs`, {
    name: 'Stock',
    view: { base: elsewhere, table: 'Zebra stock', view: 'All records' },
  })
  await catchUp()
  const said = await addFile(ann, 'zebra picture')
  const { puts } = await change([
    {
      edit: 'addComment',
      table: 'Deals',
      record: 'r_zebraTwo',
      text: 'zebra for <@@ben>',
      files: [said],
    },
    { edit: 'addComment', table: 'Deals', record: 'r_one', text: 'For <@@ben>' },
  ])
  const expectNothingHeard = () => {
    for (const one of ben.heard) expect(leakIn(one)).toBe('nothing')
    expect(ben.heard.join('')).not.toContain(hidden.id)
  }
  return {
    ...all,
    hidden,
    shown,
    said,
    note: String(puts[0].at).slice('comments/'.length),
    links,
    synced: String(synced),
    addFile,
    expectNothingHeard,
  }
}
/** Without the word itself, for somebody who asks for something hidden by its name or ID gets it back. */
const withoutAsked = (text: string, asked: unknown): string => {
  const words = JSON.stringify(asked).match(/[A-Za-z_]*zebra[A-Za-z]*(?: [a-z]+)?/gi) ?? []
  return words.toSorted((a, b) => b.length - a.length).reduce((left, word) => left.replaceAll(word, '...'), text)
}

/** Edits that Ben may make. Their answers go past what is hidden most closely. */
const worksForBen: readonly (readonly RawEdit[])[] = [
  [{ edit: 'addRecords', table: 'Deals', records: [{ id: 'r_ben', values: { Name: 'Of Ben', Tasks: ['r_call'] } }] }],
  [setDeal('r_one', { Name: 'One more', Stage: 'Won' })],
  [{ edit: 'setValues', table: 'Tasks', records: [{ id: 'r_call', values: { Deal: ['r_one', 'r_three'] } }] }],
  [{ edit: 'duplicateRecords', table: 'Tasks', records: [{ id: 'r_call', as: 'r_call2' }] }],
  [{ edit: 'duplicateRecords', table: 'Deals', records: [{ id: 'r_one', as: 'r_one2' }] }],
  [{ edit: 'upsertRecords', table: 'Deals', match: ['Name'], records: [{ values: { Name: 'Upserted' } }] }],
  [{ edit: 'moveRecords', table: 'Deals', records: ['r_one'], before: null }],
  [{ edit: 'mergeRecords', table: 'Deals', keep: 'r_one', records: ['r_one2'] }],
  [{ edit: 'addComment', table: 'Deals', record: 'r_one', text: 'Here' }],
  [{ edit: 'addView', table: 'Deals', name: 'Bens own', personal: true }],
  [setDeal('r_three', { Who: null })],
]
test('no action gives somebody anything that is hidden from them, whatever they ask for', async () => {
  const { app, ann, ben, base, key, at, hidden, shown, said, note, links, synced, expectNothingHeard } =
    await withSecrets()
  const { changes } = (await ann.send('GET', `/api/bases/${base}/history`)).body
  const { items } = (await ann.send('GET', `/api/bases/${base}/trash`)).body
  expect(changes.length).toBeGreaterThan(5)
  expect(JSON.stringify(items)).toMatch(secret)
  const next = await ben.live(base, at())
  expect(await next()).toMatchObject({ kind: 'base', limited: true })

  const csv = 'Name,Stage\nOne,Lead\nFrom a file,Lead'
  /** What to send for each part an action can take. An action with another part it needs has to say here what for. */
  const parts: Readonly<Record<string, readonly unknown[]>> = {
    base: [base],
    table: ['t_deals', 't_tasks', 't_zebra', 'Zebra pay', synced],
    record: ['r_one', 'r_three', 'r_call', 'r_zebraTwo', 'r_zebraPay'],
    records: [['r_one'], ['r_zebraTwo']],
    ids: [['r_one', 'r_zebraTwo']],
    view: [
      'v_plain',
      'v_zebra',
      'v_zebraMine',
      'v_chart',
      'v_zebraChart',
      'v_plan',
      { base, table: 't_deals', view: 'v_plain' },
    ],
    workflow: ['w_open', 'w_zebra', 'Zebra flow'],
    file: [shown.id, hidden.id, said.id],
    form: ['m_open', 'm_zebra', 'Zebra form'],
    password: ['long enough'],
    app: ['slack'],
    address: ['http://127.0.0.1:1/mine'],
    hook: ['h_1'],
    link: links.map(({ id }) => id),
    comment: [note],
    text: ['Hello'],
    all: [true],
    unread: [true],
    newAddress: [true],
    change: changes.map(({ id }: { id: string }) => id),
    items: items.map(({ item }: { item: string }) => [item]),
    field: [
      'f_name',
      'f_files',
      'f_zebra',
      'f_zebraFiles',
      'f_sum',
      'f_zebraSum',
      'f_zebraDeals',
      'f_like',
      'f_zebraLike',
    ],
    fields: [['Name'], ['f_zebra']],
    by: ['Stage', 'f_zebra'],
    measure: [{ how: 'filled', field: 'f_zebra' }],
    search: ['e'],
    sorts: [[{ field: 'f_zebra' }]],
    filter: [{ match: 'all', rules: [{ field: 'f_zebra', test: 'filled' }] }],
    columns: [{ Name: 'f_zebra' }],
    match: ['f_zebra', 'Name'],
    // Later than anything, so that nothing is in the way of an edit.
    revision: [1_000_000],
    before: [1_000],
    title: ['A copy'],
    name: ['Made'],
    says: ['Try it'],
    csv: [csv],
    excel: ['bm90IGV4Y2Vs'],
    content: ['aGVsbG8='],
    find: ['e'],
    replace: ['e'],
    host: ['example.com'],
    value: [null],
    edits: [
      ...worksForBen,
      ...allEdits.flatMap(({ name, example }) =>
        ['t_deals', 't_tasks', 't_zebra'].map((table) => [
          { edit: name, ...example, ...('table' in example ? { table } : {}) },
        ]),
      ),
    ],
  }
  const key1 = await key(ben),
    call = await agent(app, key1)
  // What reads goes first, before anything is changed.
  for (const { name, input, reads, method, path } of actions.toSorted((a, b) => Number(b.reads) - Number(a.reads))) {
    if (name === 'import_base' || name === 'create_base') continue
    const { properties = {}, required = [] } = z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' })
    const known = Object.keys(properties).filter((part) => part !== 'changeId' && parts[part] !== undefined)
    for (const part of required) expect(known, `${name} needs ${part}. Say in "parts" what to send`).toContain(part)
    const least = Object.fromEntries(
      known.filter((part) => required.includes(part)).map((part) => [part, parts[part]?.[0]]),
    )
    const asked = [least]
    // Each value of each part, and each record with each table.
    for (const part of known)
      for (const value of parts[part] ?? []) {
        if (part === 'table' && known.includes('record'))
          for (const record of parts.record ?? []) asked.push({ ...least, table: value, record })
        else asked.push({ ...least, [part]: value })
        if (known.includes('table') && ['fields', 'by', 'view', 'field', 'match'].includes(part))
          asked.push({ ...least, table: 't_zebra', [part]: value })
      }
    let worked = 0
    for (const given of asked) {
      const answer = await call(name, given)
      if (!answer.includes('"isError":true')) worked++
      expect(leakIn(withoutAsked(answer, given)), `${name} ${JSON.stringify(given)}`).toBe('nothing')
      expect(answer.replaceAll('zebra file', '')).toBe(answer)
      if (!reads) continue
      // The same for programs.
      const query = new URLSearchParams(
        Object.entries(given).map(([part, value]) => [part, typeof value === 'string' ? value : JSON.stringify(value)]),
      )
      const response = await app.request(
        `/v1${path.replaceAll(/:(\w+)/g, (_all, part: string) => String((given as Record<string, unknown>)[part]))}${method === 'GET' ? `?${query}` : ''}`,
        {
          method,
          headers: { Authorization: `Bearer ${key1}`, 'Content-Type': 'application/json' },
          ...(method === 'GET' ? {} : { body: JSON.stringify(given) }),
        },
      )
      expect(leakIn(withoutAsked(await response.text(), given)), `/v1 ${name}`).toBe('nothing')
    }
    if (name === 'edit_base') expect(worked).toBeGreaterThanOrEqual(worksForBen.length)
  }
  // The live line told Ben of all of it.
  await ann.edit(base, 0, [{ edit: 'addComment', table: 'Tasks', record: 'r_call', text: 'The end' }])
  for (;;) if (JSON.stringify(await next()).includes('The end')) break
  expectNothingHeard()
}, 60_000)

test('no page of the app gets anything that is hidden', async () => {
  const { app, ann, ben, base, at, hidden, shown, addFile } = await withSecrets()
  const { changes } = (await ann.send('GET', `/api/bases/${base}/history`)).body
  const values: Readonly<Record<string, readonly string[]>> = {
    id: [base],
    table: ['t_deals', 't_tasks', 't_zebra'],
    record: ['r_one', 'r_call', 'r_zebraTwo', 'r_zebraPay'],
    file: [shown.id, hidden.id],
    person: ['nobody'],
  }
  const routes = app.routes.filter(({ method, path }) => method === 'GET' && path.startsWith('/api/bases/:id'))
  expect(routes.length).toBeGreaterThan(8)
  for (const { path } of routes) {
    if (path.endsWith('/live')) continue
    let paths = [path]
    for (const [, part = ''] of path.matchAll(/:(\w+)/g))
      paths = paths.flatMap((one) => (values[part] ?? []).map((value) => one.replace(`:${part}`, value)))
    expect(paths.length, `Say what ${path} takes`).toBeGreaterThan(0)
    for (const one of paths) {
      const { body } = await ben.send('GET', one)
      expect(leakIn(withoutAsked(JSON.stringify(body), one)), one).toBe('nothing')
    }
  }
  const asks: readonly [string, unknown][] = [
    ['press', { workflow: 'w_zebra', records: ['r_one'] }],
    ['press', { workflow: 'w_open', records: ['r_zebraTwo'] }],
    ['press', { workflow: 'w_open', records: ['r_one'] }],
    ['webhooks', { workflow: 'w_zebra' }],
    ['secrets', { host: 'example.com', name: 'X-Key', value: 'x' }],
    ['duplicate', { title: 'Copy' }],
    ['restore', { revision: 2, changeId: 'restoring-1' }],
    ['trash', { items: ['tables/t_zebra/records/r_zebraGone'], changeId: 'bringing-1', session: 'session-x' }],
    ['trash', { items: ['tables/t_deals/records/r_gone'], changeId: 'bringing-2', session: 'session-x' }],
    ...changes.map(({ id }: { id: string }, index: number): [string, unknown] => [
      'undo',
      { changeId: `undoing-x${index}`, session: 'session-x', undoes: id },
    ]),
  ]
  const statuses: number[] = []
  for (const [what, sent] of asks) {
    const { status, body } = await ben.send('POST', `/api/bases/${base}/${what}`, sent)
    statuses.push(status)
    expect(leakIn(withoutAsked(JSON.stringify(body), sent)), what).toBe('nothing')
  }
  // Only the button on a record that he sees did something.
  expect(statuses.filter((status) => status === 200)).toHaveLength(1)
  expect((await ben.send('PATCH', `/api/bases/${base}`, { title: 'Mine' })).status).toBe(403)
  for (const path of ['history', 'trash'])
    expect((await ben.send('GET', `/api/bases/${base}/${path}`)).status).toBe(403)

  // Files: what is in a record that he sees, and what he added himself.
  const file = (id: string) => ben.send('GET', `/api/bases/${base}/files/${id}`)
  expect((await file(shown.id)).body).toBe('open file')
  expect((await file(hidden.id)).status).toBe(404)
  const own = await addFile(ben, 'mine'),
    unused = await addFile(ann, 'just added')
  expect((await file(own.id)).body).toBe('mine')
  expect((await file(unused.id)).status).toBe(404)
  const named = await ben.edit(base, at(), [setDeal('r_one', { Papers: [{ ...hidden, name: 'guess.txt' }] })])
  expect(named.body.message).toBe('guess.txt was not added to this base. Add the file first')
  expect((await ben.edit(base, at(), [setDeal('r_one', { Papers: [own] })])).status).toBe(200)
  const { records: seen } = (await ben.send('GET', `/api/bases/${base}`)).body.base.tables.t_deals
  expect(Object.keys(seen).toSorted()).toEqual(['r_one', 'r_three'])
})

test('hears of changes only what is theirs, with every revision, and loads anew when the rules are others', async () => {
  const { ann, ben, base, change, at, idOf, expectNothingHeard } = await withSecrets()
  const next = await ben.live(base, at())
  await next()
  const heard = async () => {
    for (;;) {
      const event = await next()
      if (event.kind !== 'people') return event
    }
  }
  const { revision } = await change([setDeal('r_zebraTwo', { Name: 'zebra again' })], 'Zebra words')
  expect(await heard()).toMatchObject({
    kind: 'changed',
    change: { revision, puts: [], says: 'Something changed', byName: 'Somebody', by: '' },
  })
  // The hidden workflow follows it, and is heard of just as little.
  expect(await heard()).toMatchObject({ kind: 'changed', change: { revision: revision + 1, puts: [] } })
  await ann.edit(base, revision + 1, [setDeal('r_three', { Who: idOf('ann') })])
  const left = await heard()
  expect(left.kind === 'changed' && left.change.puts).toMatchObject([
    { at: 'tables/t_deals/records/r_three', after: null },
  ])
  expect(left.kind === 'changed' && left.change.byName).toBe('ann')
  await heard()
  await ann.edit(base, revision + 3, [setDeal('r_three', { Who: idOf('ben') })])
  const back = await heard()
  expect(back.kind === 'changed' && back.change.puts).toMatchObject([{ before: null, after: { id: 'r_three' } }])
  await ann.edit(base, revision + 4, [{ edit: 'setAccess', table: 'Tasks', see: 'commenter' }])
  expect(await heard()).toEqual({ kind: 'anew', revision: revision + 5 })
  // Whoever missed something loads it all.
  const again = await ben.live(base, revision)
  await again()
  expect(await again()).toEqual({ kind: 'anew', revision: revision + 5 })
  expectNothingHeard()
  await ann.send('POST', `/api/bases/${base}/members`, { email: 'ben@example.com', role: 'owner' })
  expect(await heard()).toMatchObject({ kind: 'base', role: 'owner', limited: false })
})

test('a change that is sent twice is done once, and its answer has nothing hidden either time', async () => {
  const { ben, base, at, change, expectNothingHeard } = await withSecrets()
  const sent = {
    changeId: 'twice-the-same',
    baseRevision: at(),
    session: 'session-twice',
    says: 'Rename',
    edits: [
      { edit: 'setValues', table: 'Tasks', records: [{ id: 'r_call', values: { Name: 'Ring', Deal: ['r_three'] } }] },
    ],
  }
  const first = await ben.send('POST', `/api/bases/${base}/changes`, sent)
  expect(first.status).toBe(200)
  await change([setDeal('r_zebraTwo', { Name: 'zebra later' })])
  const second = await ben.send('POST', `/api/bases/${base}/changes`, sent)
  expect(second.body.change.puts).toEqual(first.body.change.puts)
  expect(second.body.change.id).toBe(first.body.change.id)
  // Undo of it leaves the link that he does not see.
  expect((await ben.undo(base, first.body.change.id)).status).toBe(200)
  expectNothingHeard()
})

test('what a rule hid stays unsaid when the table is deleted and its rule goes with it', async () => {
  const { ann, ben, base, change, at } = await shared('editor', [
    [
      { edit: 'addTable', id: 't_tasks', name: 'Tasks', fields: [{ id: 'f_task', name: 'Name', kind: 'text' }] },
      { edit: 'addTable', id: 't_zebra', name: 'Zebra', fields: [{ id: 'f_pay', name: 'Name', kind: 'text' }] },
      { edit: 'setAccess', table: 'Zebra', see: 'owner' },
      { edit: 'addRecords', table: 'Tasks', records: [{ id: 'r_call', values: { Name: 'Call' } }] },
    ],
  ])
  await change([{ edit: 'addRecords', table: 'Zebra', records: [{ values: { Name: 'zebra' } }] }], 'Add a zebra')
  await change([{ edit: 'deleteTable', table: 'Zebra' }], 'Delete Zebra')
  const done = await change([{ edit: 'changeTable', table: 'Tasks', name: 'Jobs' }], 'Rename Tasks')
  const now = await ben.send('GET', `/api/bases/${base}`)
  expect(now.body.limited).toBe(false)
  const { changes } = (await ben.send('GET', `/api/bases/${base}/history`)).body
  expect(changes.map(({ says }: { says: string }) => says)).toEqual(['Rename Tasks'])
  expect((await ben.send('GET', `/api/bases/${base}/trash`)).body.items).toEqual([])
  const item = 'tables/t_zebra'
  const back = await ben.send('POST', `/api/bases/${base}/trash`, {
    items: [item],
    changeId: 'bringing',
    session: 'session-x',
  })
  expect(back.status).toBe(404)
  const restore = (revision: number) =>
    ben.send('POST', `/api/bases/${base}/restore`, { revision, changeId: `restoring-${revision}` })
  expect((await restore(1)).status).toBe(403)
  expect((await restore(done.revision - 1)).status).toBe(200)
  const next = await ben.live(base, 1)
  await next()
  expect(await next()).toMatchObject({ kind: 'anew' })
  for (const one of ben.heard) expect(leakIn(withoutAsked(one, item))).toBe('nothing')
  expect((await ann.send('GET', `/api/bases/${base}/trash`)).body.items).toHaveLength(1)
  expect(at()).toBe(done.revision)
})

test('only an owner loosens a rule, also by going back to before it', async () => {
  const { ann, ben, base, change } = await shared('editor', [tables.slice(2, 3)])
  await change([{ edit: 'setAccess', table: 'Tasks', see: 'editor' }])
  const sent = { revision: 1, changeId: 'restoring-1' }
  expect((await ben.send('POST', `/api/bases/${base}/restore`, sent)).body.message).toContain('only an owner can')
  expect((await ben.edit(base, 2, [{ edit: 'setAccess', table: 'Tasks', see: null }])).status).toBe(403)
  expect((await ann.send('POST', `/api/bases/${base}/restore`, sent)).status).toBe(200)
})

test('others do not hear of a personal view, not even an owner', async () => {
  const { ann, ben, base, at } = await shared('editor', [tables.slice(2, 3)])
  const next = await ann.live(base, at())
  await next()
  const add = { edit: 'addView', id: 'v_mine', table: 'Tasks', name: 'Zebra view', personal: true }
  expect((await ben.edit(base, at(), [add], 'Add Zebra view')).status).toBe(200)
  for (;;) {
    const event = await next()
    if (event.kind !== 'changed') continue
    expect(event.change).toMatchObject({ revision: 2, puts: [] })
    break
  }
  await ann.send('GET', `/api/bases/${base}`)
  await ann.send('GET', `/api/bases/${base}/history`)
  const change = await ann.edit(base, 2, [{ edit: 'changeView', table: 'Tasks', view: 'v_mine', name: 'Seen' }])
  expect(change.status).toBe(404)
  await ann.send('GET', `/api/bases/${base}/trash`)
  for (const one of ann.heard) expect(leakIn(one)).toBe('nothing')
  expect(JSON.stringify((await ben.send('GET', `/api/bases/${base}`)).body)).toMatch(secret)
})

/** Numbers that look random and are the same each time. */
function numbers(seed: number) {
  let state = seed
  return (below: number): number => {
    state = Math.imul(state ^ (state >>> 15), 2_246_822_519) + 0x9e3779b9
    return ((state ^ (state >>> 13)) >>> 0) % below
  }
}
test.each([1, 2, 3])(
  'a page that follows the live line always has what its person may see (%i)',
  async (seed) => {
    const { ann, ben, base, idOf } = await shared('editor', [tables, records, screens, rules]),
      pick = numbers(seed),
      one = <Item>(...items: readonly Item[]): Item => items[pick(items.length)] as Item
    const known = (await ben.send('GET', `/api/bases/${base}/people`)).body.people as readonly KnownPerson[],
      people = Object.fromEntries(known.map((person) => [person.id, person]))
    const load = async (person: Person) => {
      const { base: saved, revision, role, limited } = (await person.send('GET', `/api/bases/${base}`)).body
      return { base: { ...baseShape.parse(saved), people } as Base, revision, role, limited }
    }
    const now = await load(ben)
    const page = new LocalCopy(now.base, now.revision, { id: idOf('ben'), name: 'ben' }, now.role, now.limited),
      next = await ben.live(base, now.revision)
    let made = 0,
      refused = 0,
      changed = 0,
      anew = 0
    const deal = () => one('r_one', 'r_zebraTwo', 'r_three', ...Array.from({ length: made }, (_, at) => `r_x${at + 1}`))
    const who = () => one([idOf('ben')], [idOf('ann')], [], [idOf('ben')])
    const some = (): RawEdit => {
      const table = one('t_deals', 't_deals', 't_tasks', 't_zebra')
      switch (pick(12)) {
        case 0:
        case 1:
          return { edit: 'addRecords', table, records: [{ id: `r_x${++made}`, values: { Name: `New ${made}` } }] }
        case 2:
          return { edit: 'deleteRecords', table, records: [deal()] }
        case 3:
        case 4:
          return setDeal(deal(), { Who: who() })
        case 5:
          return { edit: 'setValues', table: 't_tasks', records: [{ id: 'r_call', values: { Deal: [deal()] } }] }
        case 6:
          return setDeal(deal(), { Tasks: one<readonly string[]>(['r_call'], []) })
        case 7:
          return { edit: 'addComment', table, record: deal(), text: 'Hi' }
        case 8:
          return { edit: 'moveRecords', table: 't_deals', records: [deal()], before: one(null, deal()) }
        case 9:
          return {
            edit: 'setAccess',
            table: one('t_deals', 't_tasks'),
            records: one<object | null>({ below: 'owner', by: ['maker'] }, null, { below: 'owner', by: ['maker'] }),
            ...one<object>({}, { see: one('viewer', 'owner') }),
          }
        case 10:
          return { edit: 'mergeRecords', table: 't_deals', keep: deal(), records: [deal()] }
        default:
          return setDeal(deal(), one<object>({ Name: 'Other' }, { 'Zebra note': 'zebra' }, { Stage: 'Won' }))
      }
    }
    for (let step = 0; step < 80; step++) {
      const before = (await load(ann)).revision,
        reply = await one(ann, ann, ben).edit(base, before, [some()])
      if (reply.status !== 200) {
        refused++
        continue
      }
      const whole = await load(ann)
      while (page.revision < whole.revision) {
        const event = await next()
        if (event.kind === 'changed') page.take(event.change)
        if (event.kind === 'anew') {
          const loaded = await load(ben)
          page.anew(loaded.base, loaded.revision, loaded.role, loaded.limited)
          anew++
        }
      }
      changed++
      const right = seenBy(whole.base, idOf('ben'), 'editor')
      expect(page.base, `After ${step}`).toEqual(right)
      expect((await load(ben)).base).toEqual(right)
    }
    expect(changed).toBeGreaterThan(20)
    expect(refused).toBeGreaterThan(0)
    expect(anew).toBeGreaterThan(0)
    expect(isRefusal(page.edit('last-edit', 'Last', [{ edit: 'deleteTable', table: 't_zebra' }]))).toBe(true)
  },
  60_000,
)

/** Time that a test moves on. What is due then has run when it is done. */
class TestClock implements Clock {
  #now = Date.now()
  readonly #waiting = new Set<{ readonly at: number; readonly wake: () => void }>()
  readonly now = () => this.#now
  readonly after = (milliseconds: number, wake: () => void) => {
    const one = { at: this.#now + milliseconds, wake }
    this.#waiting.add(one)
    return () => void this.#waiting.delete(one)
  }
  async pass(milliseconds: number): Promise<void> {
    const end = this.#now + milliseconds
    for (;;) {
      const [next] = [...this.#waiting].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)
      if (next === undefined) break
      this.#waiting.delete(next)
      this.#now = Math.max(this.#now, next.at)
      next.wake()
      await new Promise((done) => setTimeout(done))
    }
    this.#now = end
  }
}
const minute = 60_000

test('people are told only of what they see, when it is written and when it is shown, in the app and by mail', async () => {
  const mails: { to: string; subject: string; text: string }[] = [],
    clock = new TestClock(),
    { ann, ben, base, change, catchUp } = await withSecrets({ clock, mail: async (one) => void mails.push(one) })
  const told = async (): Promise<Answer[]> => (await ben.send('GET', '/api/inbox')).body.items,
    watch = (table: string, record: string) => ben.send('POST', `/api/bases/${base}/watch`, { table, record, on: true })
  // Ann mentioned him at a deal of hers too.
  expect((await told()).map(({ kind, record }) => `${kind} ${record}`).toSorted()).toEqual([
    'assigned r_one',
    'assigned r_three',
    'mention r_one',
  ])
  await ben.send('POST', '/api/inbox/read', {})
  for (const [table, record] of [
    ['t_deals', 'r_zebraTwo'],
    ['t_zebra', 'r_zebraPay'],
  ] as const) {
    const refused = await watch(table, record),
      nowhere = await watch(table, 'r_nowhere')
    expect(refused.status).toBe(404)
    expect(refused.body.message.replace(record, '')).toBe(nowhere.body.message.replace('r_nowhere', ''))
  }
  expect((await watch('t_deals', 'r_one')).status).toBe(200)

  await change([setDeal('r_one', { 'Zebra note': 'zebra again' })])
  expect(await told()).toHaveLength(3)
  // A workflow of hers wrote in it since.
  await catchUp()
  await change([setDeal('r_one', { 'Zebra note': 'zebra and again', Name: 'Uno' })])
  const [changed] = await told()
  expect(changed).toMatchObject({ kind: 'change', fields: ['Name'], more: 0 })
  // Being put in a record that somebody then takes away again.
  await catchUp()
  await change([setDeal('r_zebraTwo', { Who: '@ben' })])
  expect((await told()).map(({ record }) => record)).toContain('r_zebraTwo')
  await catchUp()
  await change([setDeal('r_zebraTwo', { Who: '@ann' })])
  expect((await told()).map(({ record }) => record)).not.toContain('r_zebraTwo')
  await clock.pass(90 * minute)
  const [mail] = mails.filter(({ to }) => to === 'ben@example.com')
  expect(mail?.text).toMatch(/Uno/)
  expect(leakIn(JSON.stringify(mail))).toBe('nothing')

  // A rule that comes later takes away what was told before.
  await change([{ edit: 'setAccess', table: 'Deals', see: 'owner' }])
  expect(await told()).toEqual([])
  const next = await ben.live(base, 0)
  await next()
  await change([{ edit: 'setValues', table: 'Tasks', records: [{ id: 'r_call', values: { Name: 'Ring' } }] }])
  await next()
  expect(ben.heard.at(-1)).not.toContain('r_one')
  expect(ben.heard.filter((one) => one.includes('"kind":"watching"')).at(-1)).toContain('"records":[]')
  // Nobody learns of a rule by being told less.
  expect((await ann.send('GET', '/api/inbox')).body.items.every(({ who }: { who: string[] }) => who.length > 0)).toBe(
    true,
  )
  const leaks = ben.heard.filter((one) => !one.includes('/watch')).map(leakIn)
  // That deal was his for a moment, with its name.
  expect(leaks.filter((one) => one !== 'nothing' && !one.includes('zebra two') && !one.includes('r_zebraTwo'))).toEqual(
    [],
  )
})

test('AI writes only where the person sees all it reads and may write, also when its turn comes later', async () => {
  const clock = new TestClock(),
    asked: string[] = []
  // Each question waits until the test has it answered.
  const answers: (() => void)[] = []
  const answer = async () => {
    await clock.pass(minute)
    for (const one of answers.splice(0)) one()
    await clock.pass(minute)
  }
  const { ann, ben, base, change, catchUp } = await withSecrets({
    clock,
    ai: async ({ prompt }) => {
      asked.push(prompt)
      await new Promise<void>((done) => answers.push(done))
      return { json: { value: 'Written' } }
    },
  })
  const run = (person: Person, field: string, ids: readonly string[], table = 't_deals') =>
      person.send('POST', `/api/bases/${base}/ai`, { table, field, records: ids }),
    waits = async (person: Person): Promise<string> =>
      JSON.stringify((await person.send('GET', `/api/bases/${base}/ai`)).body.fields)
  for (const [field, id, table] of [
    ['f_zebraSum', 'r_one', 't_deals'],
    ['f_zebraDeals', 'r_call', 't_tasks'],
    ['f_sum', 'r_zebraTwo', 't_deals'],
  ] as const)
    expect((await run(ben, field, [id], table)).status).toBe(404)
  expect((await run(ben, 'f_sum', ['r_one'])).status).toBe(200)
  expect((await run(ann, 'f_sum', ['r_zebraTwo'])).status).toBe(200)
  expect((await run(ann, 'f_zebraSum', ['r_one'])).status).toBe(200)
  expect(JSON.parse(await waits(ben))).toEqual([{ table: 't_deals', field: 'f_sum', waiting: ['r_one'], problems: [] }])
  expect(await waits(ann)).toMatch(/r_zebraTwo.*f_zebraSum/)
  await answer()
  await expect.poll(async () => await waits(ann)).toBe('[]')
  expect(asked).toHaveLength(3)
  const { base: seen } = (await ben.send('GET', `/api/bases/${base}`)).body
  expect(seen.tables.t_deals.records.r_one.values.f_sum).toBe('Written')

  // He asked while he still could.
  await catchUp()
  expect((await run(ben, 'f_sum', ['r_three'])).status).toBe(200)
  await change([{ edit: 'setAccess', table: 'Deals', fields: { Sum: { change: 'owner' } } }])
  await answer()
  await expect.poll(async () => await waits(ann)).toBe('[]')
  const refused = await run(ben, 'f_sum', ['r_three'])
  expect(refused.status).toBe(403)
  expect(refused.body.message).toBe('You cannot change Sum. An owner can say who may')
  expect(
    (await ben.send('GET', `/api/bases/${base}`)).body.base.tables.t_deals.records.r_three.values.f_sum,
  ).toBeUndefined()
})

test('what sends the base somewhere is not for people who see a part of it, also when they set it up before', async () => {
  const got: string[] = [],
    service = createServer((request, response) => {
      request.on('data', (part) => got.push(String(part)))
      request.on('end', () => response.end('ok'))
    })
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done))
  closing.push(() => {
    service.closeAllConnections()
    service.close()
  })
  const host = `127.0.0.1:${(service.address() as AddressInfo).port}`,
    clock = new TestClock(),
    { app, ben, base, change, key, ann } = await shared('editor', [tables, records], { clock, sendTo: [host] }),
    bens = await key(ben)
  const hook = async (method: string, headers = bens) => {
    const response = await app.request(`/v1/bases/${base}/change-webhooks`, {
      method,
      headers: { Authorization: `Bearer ${headers}`, 'Content-Type': 'application/json' },
      ...(method === 'GET' ? {} : { body: JSON.stringify({ address: `http://${host}/in` }) }),
    })
    return { status: response.status, body: (await response.json()) as Answer }
  }
  expect((await hook('POST')).status).toBe(200)
  await change([setDeal('r_one', { Name: 'Before' })])
  await clock.pass(1_000)
  await expect.poll(() => got.length).toBe(1)
  await change([
    { edit: 'setAccess', table: 'Zebra pay', see: 'owner' },
    { edit: 'setAccess', table: 'Deals', fields: { 'Zebra note': { see: 'owner' } } },
  ])
  await change([setDeal('r_one', { 'Zebra note': 'zebra later' })])
  await clock.pass(60 * minute)
  await new Promise((done) => setTimeout(done, 50))
  expect(got.join('')).not.toMatch(/zebra later/)
  expect(await hook('GET')).toEqual({ status: 200, body: { hooks: [] } })
  expect((await hook('POST')).status).toBe(403)
  // The owner sees it there, and why it stopped.
  expect(JSON.stringify((await hook('GET', await key(ann))).body)).toMatch(/"stopped":"[^"]+"/)

  const post = async (path: string, sent: object) => (await ben.send('POST', `/api/bases/${base}/${path}`, sent)).status
  expect(await post('secrets', { host, name: 'X-Key', value: 'x' })).toBe(403)
  expect(await post('connections', { name: 'Mine', app: 'slack', address: `http://${host}/x` })).toBe(403)
  await change([
    { edit: 'addForm', id: 'm_open', table: 'Deals', name: 'Ask', open: true, questions: [{ field: 'Name' }] },
  ])
  expect(await post('form-passwords', { form: 'm_open', password: 'long enough' })).toBe(403)
})

test('a file in a comment is there for who sees the comment, and somebody who only comments adds files for nothing else', async () => {
  const { ben, base, said, at, ann, shown } = await withSecrets()
  const file = async (person: Person, id: string) => (await person.send('GET', `/api/bases/${base}/files/${id}`)).status
  expect(await file(ann, said.id)).toBe(200)
  expect(await file(ben, said.id)).toBe(404)
  const comment = (record: string, files: readonly object[]): RawEdit => ({
    edit: 'addComment',
    table: 'Deals',
    record,
    text: 'Look',
    files,
  })
  // Naming the file does not open it.
  expect((await ben.edit(base, at(), [comment('r_one', [said])])).status).not.toBe(200)
  expect(await file(ben, said.id)).toBe(404)
  await ann.send('POST', `/api/bases/${base}/members`, { email: 'ben@example.com', role: 'commenter' })
  const own = (await ben.send('POST', `/api/bases/${base}/files`, new TextEncoder().encode('mine'))).body.file
  expect((await ben.edit(base, at(), [setDeal('r_one', { Papers: [shown, own] })])).status).toBe(403)
  expect((await ben.edit(base, at(), [comment('r_zebraTwo', [own])])).status).toBe(404)
  expect((await ben.edit(base, at(), [comment('r_one', [own])])).status).toBe(200)
})

test('app pages have only what is left of them, and their buttons work on records that somebody sees', async () => {
  const { ann, ben, base } = await withSecrets()
  const { base: seen } = (await ben.send('GET', `/api/bases/${base}`)).body
  const [desk, ...others]: Answer[] = Object.values(seen.dashboards)
  expect(others).toEqual([])
  expect(desk.widgets.map(({ title }: { title: string }) => title)).toEqual(['Deals', 'Tasks', 'Win it', 'New deal'])
  expect(desk.widgets[0].fields).toHaveLength(2)
  expect(desk.widgets[0].buttons).toHaveLength(1)
  expect(desk.widgets[1].fields).toEqual(['f_task'])
  const press = (person: Person, record: string, workflow = 'w_open') =>
    person.send('POST', `/api/bases/${base}/press`, { workflow, records: [record] })
  expect((await press(ben, 'r_one')).status).toBe(200)
  expect((await press(ben, 'r_zebraTwo')).status).toBe(404)
  expect((await press(ben, 'r_one', 'w_zebraPress')).status).toBe(404)
  expect((await press(ann, 'r_one', 'w_zebraPress')).status).toBe(200)
})
