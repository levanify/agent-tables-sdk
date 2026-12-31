/**
 * Every address that a page or a visitor uses, tried as everybody who could ask. A new route fails here until it has an
 * example. The addresses for agents and programs are in actions.test.ts.
 */
import { beforeAll, describe, expect, test } from 'vitest'
import { examples as tried } from './action-examples.ts'
import { type ActionName, actions } from './actions/index.ts'
import { type Answer, everybody, origin, type Somebody, type Stock, stockroom } from './stock.ts'

interface Example {
  /** What stands for the parts of the address, beyond the base. A query can follow. */
  readonly at?: (s: Stock) => Readonly<Record<string, string>>
  readonly query?: (s: Stock) => string
  readonly sends?: (s: Stock) => unknown
  /** A part of the answer: of the JSON, or of the text. */
  readonly gives: (s: Stock) => object | string
  /** Who may, with a base that is shared with them. `account` is everybody who is signed in, `open` really everybody. */
  readonly least: 'viewer' | 'commenter' | 'editor' | 'owner' | 'account' | 'open'
  /** It changes what is stored. Nothing else may. `ben` is for what only he has anything of. */
  readonly saves?: true | 'ben'
  /** It works on the base that has a table filled from the other. */
  readonly onShelf?: true
}
const teas = { table: 'Teas' }
const sent = (changeId: string) => ({ changeId: `${changeId}-12345678`, session: 'a page in a test' })
const token = (s: Stock) => ({ token: s.token })
const form = (s: Stock) => ({ base: s.base, form: 'm_ask' })
const record = { table: 't_teas', record: 'r_sencha' }
const id = (prefix: string) => expect.stringMatching(new RegExp(`^${prefix}_[0-9a-f]{24}$`))
const bytes = new TextEncoder().encode('A leaf')

const examples: Readonly<Record<string, Example>> = {
  'GET /healthz': { least: 'open', gives: () => 'ok' },
  'GET /v1/openapi.json': {
    least: 'open',
    gives: () => ({ openapi: '3.1.0', paths: { '/bases/{base}/edits': { post: { operationId: 'edit_base' } } } }),
  },
  // What it does for the right secret is in workflows.test.ts.
  'POST /v1/hooks/:base/:workflow/:secret?': {
    least: 'open',
    at: ({ base }) => ({ base, workflow: 'w_hook', 'secret?': 'wrong' }),
    sends: () => ({ name: 'Matcha' }),
    gives: () => ({ refused: 'not_there' }),
  },
  'GET /api/views/:token': {
    least: 'open',
    at: token,
    gives: () => '"name":"Teas"',
  },
  'POST /api/views/:token/open': {
    least: 'open',
    at: token,
    sends: () => ({ password: 'none is needed' }),
    gives: () => ({}),
  },
  'GET /api/views/:token/csv': { least: 'open', at: token, gives: () => 'Sencha,4,Green,note.txt' },
  'GET /api/views/:token/files/:file': {
    least: 'open',
    at: (s) => ({ ...token(s), file: s.note }),
    gives: () => 'Leaves',
  },
  'GET /api/forms/:base/:form': {
    least: 'open',
    at: form,
    gives: () => ({ form: { name: 'Ask' }, mostInFile: expect.any(Number) }),
  },
  'POST /api/forms/:base/:form/pass': {
    least: 'open',
    at: form,
    sends: () => ({ password: 'none is needed' }),
    gives: () => ({ pass: '' }),
  },
  'POST /api/forms/:base/:form/records': {
    least: 'open',
    at: form,
    sends: () => ({ field: 'f_photo', search: '' }),
    gives: () => ({ refused: 'not_there' }),
  },
  'POST /api/forms/:base/:form/files/:field': {
    least: 'open',
    saves: true,
    at: (s) => ({ ...form(s), field: 'f_photo' }),
    sends: () => bytes,
    gives: () => ({ file: { id: id('x'), name: 'note.txt', size: 6 } }),
  },
  'POST /api/forms/:base/:form': {
    least: 'open',
    saves: true,
    at: form,
    sends: () => ({ answers: { f_name: 'Rooibos' } }),
    gives: () => ({}),
  },
  'GET /api/me': { least: 'open', gives: () => ({ isAlone: false, mostInFile: 25_000_000 }) },
  'GET /api/connecting': { least: 'account', gives: () => ({ address: `${origin}/mcp`, key: null }) },
  'GET /api/inbox': { least: 'account', gives: () => ({ unread: expect.any(Number), items: expect.any(Array) }) },
  'POST /api/inbox/read': { least: 'account', saves: 'ben', sends: () => ({}), gives: () => ({}) },
  'GET /api/inbox/settings': { least: 'account', gives: () => ({ off: [], email: true, sendsMail: false }) },
  'POST /api/inbox/settings': {
    least: 'account',
    saves: true,
    sends: () => ({ off: ['comment'], email: false }),
    gives: () => ({}),
  },
  'GET /api/bases': { least: 'account', gives: () => ({ bases: expect.any(Array), deleted: [] }) },
  'POST /api/bases': {
    least: 'account',
    saves: true,
    sends: () => ({ title: 'Cups' }),
    gives: () => ({ id: id('a') }),
  },
  'POST /api/bases/import': {
    least: 'account',
    saves: true,
    sends: () => ({
      ...{ kind: 'agent-tables-base', version: 1, title: 'Cups' },
      base: { tables: {}, comments: {}, forms: {}, dashboards: {}, workflows: {} },
    }),
    gives: () => ({ id: id('a') }),
  },
  'GET /api/bases/:id': {
    least: 'viewer',
    gives: ({ revision }) => ({ title: 'Tea shop', revision, base: { tables: { t_teas: { name: 'Teas' } } } }),
  },
  'GET /api/bases/:id/people': {
    least: 'viewer',
    gives: () => ({ people: expect.arrayContaining([expect.objectContaining({ name: 'Ann' })]) }),
  },
  'PATCH /api/bases/:id': {
    least: 'editor',
    saves: true,
    sends: () => ({ title: 'Tea house' }),
    gives: () => ({}),
  },
  'DELETE /api/bases/:id': { least: 'owner', saves: true, gives: () => ({}) },
  'POST /api/bases/:id/duplicate': {
    least: 'viewer',
    saves: true,
    sends: () => ({ title: 'Copy' }),
    gives: () => ({ id: id('a') }),
  },
  'GET /api/bases/:id/sharing': {
    least: 'viewer',
    gives: () => ({ name: 'Tea shop', shares: expect.arrayContaining([expect.objectContaining({ name: 'Ann' })]) }),
  },
  'POST /api/bases/:id/sharing': {
    least: 'owner',
    saves: true,
    sends: () => ({ principal: 'the colleague', role: 'viewer' }),
    gives: () => ({}),
  },
  'DELETE /api/bases/:id/sharing': {
    least: 'owner',
    saves: true,
    sends: () => ({ principal: 'the asker' }),
    gives: () => ({}),
  },
  'POST /api/bases/:id/changes': {
    least: 'editor',
    saves: true,
    sends: ({ revision }) => ({
      ...{ ...sent('change'), says: 'Sell one', baseRevision: revision },
      edits: [{ edit: 'setValues', table: 'Teas', records: [{ id: 'r_sencha', values: { Left: 3 } }] }],
    }),
    gives: ({ revision }) => ({ change: { revision: revision + 1, says: 'Sell one', via: 'web' } }),
  },
  'POST /api/bases/:id/undo': {
    least: 'editor',
    saves: true,
    sends: ({ change }) => ({ ...sent('undo'), undoes: change }),
    gives: ({ revision }) => ({ change: { revision: revision + 1 } }),
  },
  'GET /api/bases/:id/history': {
    least: 'viewer',
    query: () => '?before=2',
    gives: () => ({ changes: [{ revision: 1, says: 'Set up' }] }),
  },
  'GET /api/bases/:id/tables/:table/records/:record/history': {
    least: 'viewer',
    at: () => record,
    query: () => '?before=2',
    gives: () => ({ changes: [{ revision: 1, what: 'added' }] }),
  },
  'GET /api/bases/:id/trash': {
    least: 'viewer',
    gives: ({ deleted }) => ({ count: 1, items: [{ item: deleted, name: 'Dust' }] }),
  },
  'POST /api/bases/:id/trash': {
    least: 'editor',
    saves: true,
    sends: ({ deleted }) => ({ ...sent('back'), items: [deleted] }),
    gives: ({ revision }) => ({ change: { revision: revision + 1 }, missing: [] }),
  },
  'POST /api/bases/:id/restore': {
    least: 'editor',
    saves: true,
    sends: () => ({ changeId: 'restore-12345678', revision: 1 }),
    gives: ({ revision }) => ({ change: { revision: revision + 1 } }),
  },
  'GET /api/bases/:id/runs': { least: 'viewer', gives: () => ({ runs: [{ workflow: 'w_sold', problem: null }] }) },
  'POST /api/bases/:id/press': {
    least: 'editor',
    saves: true,
    sends: () => ({ workflow: 'w_sold', records: ['r_sencha'] }),
    gives: () => ({ workflow: 'w_sold', records: 1, problem: null }),
  },
  'POST /api/bases/:id/watch': {
    least: 'viewer',
    saves: true,
    sends: () => ({ ...record, on: true }),
    gives: () => ({ watching: true }),
  },
  'GET /api/bases/:id/ai': {
    least: 'viewer',
    gives: () => ({ isOn: true, fields: [{ field: 'f_sum', waiting: ['r_again'] }] }),
  },
  'POST /api/bases/:id/ai': {
    least: 'editor',
    saves: true,
    sends: () => ({ ...teas, field: 'f_sum', records: ['r_sencha'] }),
    gives: () => ({ asked: 1 }),
  },
  'POST /api/bases/:id/ai/cancel': {
    least: 'editor',
    saves: true,
    sends: () => ({ ...teas, field: 'f_sum' }),
    gives: () => ({ canceled: 1 }),
  },
  'POST /api/bases/:id/webhooks': {
    least: 'editor',
    saves: true,
    sends: () => ({ workflow: 'w_hook' }),
    gives: ({ base }) => ({ address: expect.stringContaining(`/v1/hooks/${base}/w_hook/`) }),
  },
  'GET /api/bases/:id/form-passwords': { least: 'viewer', gives: () => ({ forms: [] }) },
  'POST /api/bases/:id/form-passwords': {
    least: 'editor',
    saves: true,
    sends: () => ({ form: 'm_ask', password: 'open sesame' }),
    gives: () => ({}),
  },
  'GET /api/bases/:id/secrets': {
    least: 'viewer',
    gives: () => ({ headers: [], connections: [{ name: 'Sales', app: 'slack', host: 'hooks.slack.com' }] }),
  },
  'POST /api/bases/:id/secrets': {
    least: 'editor',
    saves: true,
    sends: () => ({ host: 'hooks.example.com', name: 'Authorization', value: 'Bearer hidden' }),
    gives: () => ({}),
  },
  'POST /api/bases/:id/connections': {
    least: 'editor',
    saves: true,
    sends: () => ({ name: 'Stock', app: 'slack', address: 'https://hooks.slack.com/services/T0/B0/y' }),
    gives: () => ({}),
  },
  'POST /api/bases/:id/connections/remove': {
    least: 'editor',
    saves: true,
    sends: () => ({ name: 'Sales' }),
    gives: () => ({}),
  },
  'POST /api/bases/:id/scripts': {
    least: 'editor',
    sends: () => ({ scripts: [{ code: 'output = 1 + 1', input: {} }] }),
    gives: () => ({ answers: [{ output: 2 }] }),
  },
  'GET /api/bases/:id/change-hooks': { least: 'viewer', gives: ({ hook }) => ({ hooks: [{ hook }] }) },
  'POST /api/bases/:id/change-hooks/remove': {
    least: 'editor',
    saves: true,
    sends: ({ hook }) => ({ hook }),
    gives: () => ({}),
  },
  'GET /api/bases/:id/tables/:table/csv': { least: 'viewer', at: () => teas, gives: () => 'Sencha,4,Green,note.txt' },
  'POST /api/bases/:id/files': {
    least: 'commenter',
    saves: true,
    sends: () => bytes,
    gives: () => ({ file: { id: id('x'), name: 'note.txt', size: 6 } }),
  },
  'GET /api/bases/:id/files/:file': { least: 'viewer', at: ({ note }) => ({ file: note }), gives: () => 'Leaves' },
  'GET /api/bases/:id/links': { least: 'editor', gives: ({ link }) => ({ links: [{ id: link }] }) },
  'POST /api/bases/:id/links': {
    least: 'editor',
    saves: true,
    sends: ({ view }) => ({ ...teas, view, password: 'open sesame' }),
    gives: () => ({ id: id('l'), hasPassword: true }),
  },
  'PATCH /api/bases/:id/links/:link': {
    least: 'editor',
    saves: true,
    at: ({ link }) => ({ link }),
    sends: () => ({ csv: false }),
    gives: ({ link }) => ({ id: link, csv: false }),
  },
  'DELETE /api/bases/:id/links/:link': {
    least: 'editor',
    saves: true,
    at: ({ link }) => ({ link }),
    gives: () => ({}),
  },
  'GET /api/bases/:id/syncs': {
    least: 'viewer',
    onShelf: true,
    gives: ({ filled }) => ({ syncs: [{ table: filled, problem: null }] }),
  },
  'GET /api/bases/:id/syncs/from': {
    least: 'viewer',
    onShelf: true,
    query: ({ base }) => `?base=${base}`,
    gives: () => ({}),
  },
  'POST /api/bases/:id/syncs': {
    least: 'editor',
    saves: true,
    onShelf: true,
    sends: ({ base, view }) => ({ name: 'More', view: { base, table: 't_teas', view } }),
    gives: () => ({ table: id('t'), records: 3 }),
  },
  'PATCH /api/bases/:id/syncs/:table': {
    least: 'editor',
    saves: true,
    onShelf: true,
    at: ({ filled }) => ({ table: filled }),
    sends: () => ({ keeps: true }),
    gives: () => ({ updated: expect.any(String) }),
  },
  'POST /api/bases/:id/syncs/:table/update': {
    least: 'editor',
    saves: true,
    onShelf: true,
    at: ({ filled }) => ({ table: filled }),
    gives: () => ({ updated: expect.any(String) }),
  },
}
/** They have tests of their own, for what an example cannot show. */
const elsewhere: Readonly<Record<string, string>> = {
  'ALL /mcp': 'What agents do there is in actions.test.ts. For those who may not, see addresses.test.ts',
  'GET /app/:base/:page?': 'It only sends on. See addresses.test.ts',
  'GET /api/bases/:id/live': 'It never ends. See addresses.test.ts and access.test.ts',
  'POST /api/bases/:id/bring-back': 'It needs a deleted base. See addresses.test.ts',
}

let room: Awaited<ReturnType<typeof stockroom>>
beforeAll(async () => {
  room = await stockroom()
})
type Copy = Awaited<ReturnType<typeof room.copy>>

async function ask(here: Copy, route: string, who?: Copy['who'], stock = room.stock) {
  const { team } = room,
    { at, query, sends, onShelf } = examples[route] ?? { gives: () => ({}) },
    [method = '', pattern = ''] = route.split(' ')
  const parts = { id: onShelf ? stock.shelf : stock.base, ...at?.(stock) }
  const path = pattern.replace(/:(\w+\??)/g, (_, part: keyof typeof parts) => encodeURIComponent(parts[part])),
    told = sends?.(stock)
  const principal = { 'the colleague': here.colleague, 'the asker': who }
  const response = await here.page(
    who,
    method,
    `${path}${query?.(stock) ?? ''}`,
    typeof told === 'object' && told !== null && 'principal' in told
      ? { ...told, principal: principal[told.principal as keyof typeof principal]?.in(team.home) }
      : told,
  )
  return { status: response.status, text: await response.text() }
}
function expectAnswer(text: string, wanted: object | string) {
  if (typeof wanted === 'string') expect(text).toContain(wanted)
  else {
    const said: Answer = JSON.parse(text)
    expect(said).toMatchObject(wanted)
  }
}
/** From the one that may do everything. */
const roles: readonly string[] = everybody
const isWithout = (role: Somebody) => role === 'colleague' || role === 'stranger'

test('every address has an example', async () => {
  const { app, close } = await room.copy()
  const forAgents = new Set(actions.map(({ method, path }) => `${method} /v1${path}`)),
    served = app.routes
      // The others with a * or for every method stand before an address, and are none.
      .filter(({ method, path }) => method !== 'ALL' || path === '/mcp')
      .map(({ method, path }) => `${method} ${path}`)
      .filter((route) => !forAgents.has(route))
  expect([...new Set(served)].toSorted()).toEqual([...Object.keys(examples), ...Object.keys(elsewhere)].toSorted())
  await close()
})

const isFor = (wanted: (least: Example['least']) => boolean) =>
  Object.entries(examples).filter(([, { least }]) => wanted(least))

describe.each(isFor((least) => least === 'open'))('%s', (route, { gives, saves }) => {
  test('is open to somebody without an account', async () => {
    const here = await room.copy(),
      before = await here.contents()
    const { text } = await ask(here, route),
      now = await here.contents()
    expectAnswer(text, gives(room.stock))
    if (saves) expect(now, 'Nothing was saved').not.toEqual(before)
    else expect(now, 'Something was saved').toEqual(before)
    await here.close()
  })
})

describe.each(isFor((least) => least !== 'open'))('%s', (route, { gives, least, saves }) => {
  test('answers whoever may ask, and nobody else', async () => {
    let here = await room.copy()
    const nothing = await here.contents()
    expect((await ask(here, route)).status, 'Somebody who is not signed in').toBe(401)
    expect(await here.contents()).toEqual(nothing)
    for (const role of everybody.toReversed()) {
      const { who } = await here.as(role),
        before = await here.contents(),
        { status, text } = await ask(here, route, who)
      const isEnough = least === 'account' || (!isWithout(role) && everybody.indexOf(role) <= roles.indexOf(least))
      if (isEnough) {
        expect([role, status, text]).toEqual([role, 200, text])
        expectAnswer(text, gives(room.stock))
      } else expect([role, status]).toEqual([role, isWithout(role) ? 404 : 403])
      const now = await here.contents()
      if (isEnough && (saves === true || (saves === 'ben' && !isWithout(role))))
        expect(now, 'Nothing was saved').not.toEqual(before)
      else expect(now, 'Something was saved').toEqual(before)
      if (isEnough && saves) {
        await here.close()
        here = await room.copy()
      }
    }
    await here.close()
  })
})

test('an organization neither sees nor changes what belongs to another, by any tool or address', async () => {
  const { stock } = room,
    here = await room.copy(),
    { who, agent } = await here.as('stranger')
  const own: string = (await here.call(agent, 'create_base', { title: 'Elsewhere' })).base
  await here.call(agent, 'edit_base', {
    ...{ base: own, revision: 0, says: 'Set up' },
    edits: [{ edit: 'addTable', id: 't_teas', name: 'Teas', fields: [{ id: 'f_name', name: 'Name', kind: 'text' }] }],
  })
  const rows = async () =>
      Object.values(await here.contents()).flatMap((rows) =>
        (JSON.parse(String(rows)) as object[]).map((row) => JSON.stringify(row)),
      ),
    before = await rows()
  let answers = '',
    asked = ''
  // Everything is asked about the base of the others, and about their own with the IDs of the others.
  for (const base of [stock.base, own]) {
    const as = { ...stock, base, shelf: base === own ? own : stock.shelf }
    for (const { name } of actions) {
      const input =
        name === 'edit_outcome'
          ? { base, operationKey: 'first' }
          : tried[name as Exclude<ActionName, 'edit_outcome'>].input(as)
      asked += JSON.stringify(input)
      answers += JSON.stringify(await here.tool(agent, name, input))
    }
    for (const [route, { least, at, query, sends }] of Object.entries(examples)) {
      // What is open to everybody is open to them too.
      if (least === 'open') continue
      asked += JSON.stringify([at?.(as), query?.(as), sends?.(as)])
      answers += (await ask(here, route, who, as)).text
    }
  }
  const theirs = [
    'Tea shop',
    'Shelf',
    'Cupboard',
    'Assam',
    'Dust',
    'Order more',
    'note.txt',
    'Ben',
    stock.shelf,
    stock.token,
  ]
  // What they sent themselves says nothing.
  const told = theirs.filter((text) => !asked.includes(text))
  expect(told.length).toBeGreaterThan(5)
  expect(told.filter((text) => answers.includes(text))).toEqual([])
  const after = await rows()
  expect(before.filter((row) => !row.includes(own) && !after.includes(row))).toEqual([])
  const made = after.filter((row) => !before.includes(row))
  expect(made.length).toBeGreaterThan(5)
  expect(made.filter((row) => [stock.base, stock.shelf].some((base) => JSON.parse(row).base === base))).toEqual([])
  await here.close()
})
