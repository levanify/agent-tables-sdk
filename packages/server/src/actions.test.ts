/**
 * Every action, tried as everybody who could call it. A new action does not compile until it has an example here, and
 * the example is then run over MCP and HTTP, as each role, by an agent that only reads, and twice.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { Action } from './action.ts'
import { type ActionName, actions } from './actions.ts'
import { type Answer, everybody, type Somebody, type Stock, stockroom } from './stock.ts'

interface Example {
  readonly input: (s: Stock) => Record<string, unknown>
  /** A part of the answer that shows that it worked. */
  readonly gives: (s: Stock) => object
  /** Who may do it with a base that is shared with them. `anyone` needs no base. */
  readonly least: 'viewer' | 'commenter' | 'editor' | 'anyone'
  /** For a write: a read that shows what is different then, and a part of its answer. */
  readonly after?: (s: Stock, answer: Answer) => readonly [ActionName, object, object]
  /** For a write that does its work once more when it is sent again. Says how it adds up then. */
  readonly repeats?: string
}
const teas = ({ base }: Stock) => ({ base, table: 'Teas' })
const id = (prefix: string) => expect.stringMatching(new RegExp(`^${prefix}_[0-9a-f]{24}$`))
const next = (s: Stock) => ({ revision: s.revision + 1, change: id('h') })
const names = (s: Stock, ...expected: readonly string[]) =>
  [
    'read_records',
    { ...teas(s), fields: ['Name'] },
    { records: expected.map((Name) => ({ values: { Name } })) },
  ] as const
const sencha = (s: Stock, values: object) =>
  ['read_record', { base: s.base, table: 't_teas', record: 'r_sencha' }, { record: { values } }] as const
const text = (said: string) => Buffer.from(said).toString('base64')

/** What edit_outcome finds depends on the connection that asks. server.test.ts tries it. */
const examples: Record<Exclude<ActionName, 'edit_outcome'>, Example> = {
  list_bases: {
    least: 'anyone',
    input: () => ({ text: 'TEA' }),
    gives: () => ({ bases: expect.any(Array) }),
  },
  create_base: {
    least: 'anyone',
    input: () => ({ title: 'Cups' }),
    gives: () => ({ base: id('a'), revision: 0 }),
    after: (_, { base }) => ['read_base', { base }, { title: 'Cups', yourRole: 'owner', tables: [] }],
    repeats: 'It makes a second base. list_bases shows both.',
  },
  rename_base: {
    least: 'editor',
    input: ({ base }) => ({ base, title: 'Tea house' }),
    gives: ({ base }) => ({ base, title: 'Tea house' }),
    after: ({ base }) => ['read_base', { base }, { title: 'Tea house' }],
  },
  duplicate_base: {
    least: 'viewer',
    input: ({ base }) => ({ base, title: 'Copy' }),
    gives: () => ({ base: id('a'), revision: 0 }),
    after: (_, { base }) => [
      'read_base',
      { base },
      { title: 'Copy', yourRole: 'owner', tables: [{ records: 3 }], forms: [{ open: false }], workflows: [{}, {}] },
    ],
    repeats: 'It makes a second copy. list_bases shows both.',
  },
  read_base: {
    least: 'viewer',
    input: ({ base }) => ({ base }),
    gives: ({ base, revision }) => ({
      ...{ title: 'Tea shop', revision, tables: [{ id: 't_teas', name: 'Teas', records: 3 }] },
      forms: [{ name: 'Ask', open: true, hasPassword: false, address: `http://localhost:4500/#form/${base}/m_ask` }],
      workflows: [{ name: 'Sold out' }, { name: 'Delivery' }],
    }),
  },
  export_base: {
    least: 'viewer',
    input: ({ base }) => ({ base }),
    gives: () => ({ file: { kind: 'agent-tables-base', title: 'Tea shop', base: { tables: { t_teas: {} } } } }),
  },
  import_base: {
    least: 'anyone',
    input: () => ({
      title: 'Came in',
      file: {
        ...{ kind: 'agent-tables-base', version: 1, title: 'Cups' },
        base: { tables: {}, comments: {}, forms: {}, dashboards: {}, workflows: {} },
      },
    }),
    gives: () => ({ base: id('a'), revision: 0 }),
    after: (_, { base }) => ['read_base', { base }, { title: 'Came in', tables: [] }],
    repeats: 'It makes a second base. list_bases shows both.',
  },
  undo_change: {
    least: 'editor',
    input: ({ base, change }) => ({ base, change, changeId: 'undo-1' }),
    gives: next,
    after: (s) => sencha(s, { Left: 3 }),
  },
  restore_version: {
    least: 'editor',
    input: ({ base }) => ({ base, revision: 1, changeId: 'restore-1' }),
    gives: next,
    after: (s) => names(s, 'Sencha', 'Assam', 'Assam', 'Dust'),
  },
  base_history: {
    least: 'viewer',
    input: ({ base, revision }) => ({ base, before: revision }),
    gives: ({ revision }) => ({
      changes: expect.arrayContaining([
        expect.objectContaining({ revision: revision - 1, byName: 'Sold out', via: 'workflow' }),
        expect.objectContaining({ revision: 1, byName: 'Claude for Ann', via: 'agent', says: 'Set up' }),
      ]),
    }),
  },
  read_trash: {
    least: 'viewer',
    input: ({ base }) => ({ base }),
    gives: ({ deleted }) => ({
      ...{
        count: 1,
        items: [{ item: deleted, kind: 'record', name: 'Dust', table: 'Teas', byName: 'Claude for Ann' }],
      },
    }),
  },
  bring_back: {
    least: 'editor',
    input: ({ base, deleted }) => ({ base, items: [deleted], changeId: 'back-1' }),
    gives: (s) => ({ ...next(s), missing: [] }),
    after: (s) => names(s, 'Sencha', 'Assam', 'Assam', 'Dust'),
  },
  read_record: {
    least: 'viewer',
    input: ({ base }) => ({ base, table: 't_teas', record: 'r_sencha' }),
    gives: ({ base, revision, note }) => ({
      ...{ base, table: 't_teas', revision },
      record: {
        id: 'r_sencha',
        comments: 1,
        values: { Name: 'Sencha', Left: 4, Kind: 'Green', Photo: [{ id: note }] },
      },
    }),
  },
  read_records: {
    least: 'viewer',
    input: (s) => ({
      ...{ ...teas(s), view: s.view, fields: ['Name', 'Left'], limit: 1, after: 1 },
      filter: { rules: [{ field: 'Left', test: 'more', value: 0 }] },
      sorts: [{ field: 'Left' }],
    }),
    gives: ({ revision }) => ({ revision, count: 2, records: [{ id: 'r_assam', values: { Name: 'Assam', Left: 5 } }] }),
  },
  summarize_records: {
    least: 'viewer',
    input: (s) => ({ ...teas(s), by: 'Kind', measure: { how: 'sum', field: 'Left' } }),
    gives: () => ({
      ...{ records: 3, value: 9 },
      groups: [
        { Kind: 'Green', records: 1, value: 4 },
        { Kind: 'Black', records: 2, value: 5 },
      ],
    }),
  },
  record_history: {
    least: 'viewer',
    input: (s) => ({ ...teas(s), record: 'r_sencha', limit: 2 }),
    gives: ({ change }) => ({
      next: 2,
      changes: [
        { what: 'changed', fields: [{ field: 'Photo', after: 'note.txt' }] },
        { id: change, what: 'changed', fields: [{ field: 'Left', before: '3', after: '4' }] },
      ],
    }),
  },
  find_duplicates: {
    least: 'viewer',
    input: (s) => ({ ...teas(s), fields: ['Name'] }),
    gives: ({ revision }) => ({ revision, count: 1, groups: [['r_assam', 'r_again']] }),
  },
  preview_replace: {
    least: 'viewer',
    input: (s) => ({ ...teas(s), find: 'assam', replace: 'Darjeeling', fields: ['Name'] }),
    gives: ({ revision }) => ({
      ...{ revision, count: 2 },
      changes: [{ record: 'r_assam', field: 'Name', before: 'Assam', after: 'Darjeeling' }, { record: 'r_again' }],
    }),
  },
  replace_text: {
    least: 'editor',
    input: (s) => ({
      ...{ ...teas(s), revision: s.revision, find: 'Assam', matchCase: true, whole: true },
      ...{ replace: 'Darjeeling', changeId: 'replace-1' },
    }),
    gives: (s) => ({ ...next(s), replaced: 2, left: 0 }),
    after: (s) => names(s, 'Sencha', 'Darjeeling', 'Darjeeling'),
  },
  edit_base: {
    least: 'editor',
    input: ({ base, revision }) => ({
      ...{ base, revision, says: 'Sold two', changeId: 'sold-1' },
      edits: [
        { edit: 'setValues', table: 'Teas', records: [{ id: 'r_sencha', values: { Left: 2 } }] },
        { edit: 'addRecords', table: 'Teas', records: [{ id: 'r_oolong', values: { Name: 'Oolong' } }] },
      ],
    }),
    gives: (s) => ({ ...next(s), made: ['r_oolong'] }),
    after: (s) => sencha(s, { Left: 2 }),
  },
  list_edits: {
    least: 'anyone',
    input: () => ({ names: ['setValues'] }),
    gives: () => ({ edits: [{ edit: 'setValues', example: { edit: 'setValues' }, input: { type: 'object' } }] }),
  },
  list_functions: {
    least: 'anyone',
    input: () => ({}),
    gives: () => ({ functions: expect.arrayContaining([expect.objectContaining({ name: 'IF', gives: 'yes' })]) }),
  },
  import_csv: {
    least: 'editor',
    input: ({ base }) => ({ base, name: 'Cups', csv: 'Cup,Size\nBlue,2\n', changeId: 'csv-1' }),
    gives: (s) => ({ ...next(s), made: [id('t'), expect.any(String), expect.any(String), expect.any(String)] }),
    after: ({ base }) => ['read_records', { base, table: 'Cups' }, { records: [{ values: { Cup: 'Blue', Size: 2 } }] }],
  },
  export_csv: {
    least: 'viewer',
    input: (s) => ({ ...teas(s), view: s.view }),
    gives: () => ({
      csv: 'Name,Left,Kind,Photo,Summary\r\nSencha,4,Green,note.txt,\r\nAssam,5,Black,,\r\nAssam,0,Black,,\r\n',
    }),
  },
  import_excel: {
    least: 'editor',
    input: ({ base, excel }) => ({ base, excel, changeId: 'excel-1' }),
    gives: next,
    after: ({ base }) => ['read_records', { base, table: 'Cups' }, { records: [{ values: { Cup: 'Blue', Size: 2 } }] }],
  },
  import_records: {
    least: 'editor',
    input: (s) => ({ ...teas(s), csv: 'Tea,Left\nSencha,9\nMatcha,1\n', columns: { Tea: 'Name' }, match: 'Name' }),
    gives: (s) => ({ ...next(s), added: 1, changed: 1, same: 0, leftOut: [], problemCount: 0 }),
    after: (s) => names(s, 'Sencha', 'Assam', 'Assam', 'Matcha'),
  },
  export_excel: {
    least: 'viewer',
    input: (s) => teas(s),
    // The first letters of every .xlsx file. exchange.test.ts reads one again.
    gives: () => ({ excel: expect.stringMatching(/^UEsDB.{500}/) }),
  },
  add_file: {
    least: 'editor',
    input: (s) => ({
      ...{ ...teas(s), record: 'r_sencha', field: 'Photo', name: 'leaf.txt', content: text('A leaf') },
      changeId: 'file-1',
    }),
    gives: (s) => ({ ...next(s), file: { id: id('x'), name: 'leaf.txt', size: 6 } }),
    after: (s, { file }) => sencha(s, { Photo: [{ id: s.note }, { id: file.id }] }),
  },
  read_file: {
    least: 'viewer',
    input: ({ base, note }) => ({ base, file: note }),
    gives: ({ note }) => ({ file: { id: note, name: 'note.txt' }, text: 'Leaves' }),
  },
  record_comments: {
    least: 'viewer',
    input: (s) => ({ ...teas(s), record: 'r_sencha' }),
    gives: ({ comment }) => ({
      threads: [{ done: false, comments: [{ id: comment, byName: 'Claude for Ann', text: 'Order more' }] }],
      people: expect.arrayContaining([expect.objectContaining({ name: 'Ann' })]),
    }),
  },
  add_comment_file: {
    least: 'commenter',
    input: (s) => ({
      ...{ ...teas(s), record: 'r_sencha', text: 'See', replyTo: s.comment, name: 'bill.txt', content: text('4.50') },
      changeId: 'comment-1',
    }),
    gives: (s) => ({ ...next(s), file: { name: 'bill.txt', size: 4 } }),
    after: (s, { comment }) => [
      'record_comments',
      { ...teas(s), record: 'r_sencha' },
      { threads: [{ comments: [{ id: s.comment }, { id: comment, text: 'See', files: [{ name: 'bill.txt' }] }] }] },
    ],
  },
  try_workflow: {
    least: 'viewer',
    input: ({ base }) => ({ base, workflow: 'Sold out', record: 'r_sencha' }),
    gives: () => ({ fits: true, steps: [{ shows: [{ did: 'changed', record: 'Sencha', values: { Left: 0 } }] }] }),
  },
  run_workflow: {
    least: 'editor',
    input: ({ base }) => ({ base, workflow: 'Sold out', records: ['r_sencha'] }),
    gives: () => ({ workflow: 'w_sold', records: 1, problem: null }),
    after: (s) => sencha(s, { Left: 0 }),
    repeats: 'It runs again, as with a button that is pressed twice. workflow_runs shows both.',
  },
  workflow_runs: {
    least: 'viewer',
    input: ({ base }) => ({ base, workflow: 'Sold out' }),
    gives: () => ({ runs: [{ workflow: 'w_sold', records: 1, problem: null, waiting: 0 }] }),
  },
  make_webhook: {
    least: 'editor',
    input: ({ base }) => ({ base, workflow: 'Delivery' }),
    gives: ({ base }) => ({ address: expect.stringContaining(`http://localhost:4500/v1/hooks/${base}/w_hook/`) }),
    repeats: 'It makes a new address, and the one before stops.',
  },
  set_secret_header: {
    least: 'editor',
    input: ({ base }) => ({ base, host: 'hooks.example.com', name: 'Authorization', value: 'Bearer hidden' }),
    gives: () => ({ headers: [{ host: 'hooks.example.com', name: 'Authorization' }] }),
    after: ({ base }) => ['list_connections', { base }, { secretHeaders: [{ name: 'Authorization' }] }],
  },
  list_connections: {
    least: 'viewer',
    input: ({ base }) => ({ base }),
    gives: () => ({ sendTo: ['hooks.example.com', 'hooks.slack.com'], canEmail: false }),
  },
  set_connection: {
    least: 'editor',
    input: ({ base }) => ({ base, name: 'Stock', app: 'slack', address: 'https://hooks.slack.com/services/T0/B0/y' }),
    gives: () => ({ connections: [{ name: 'Sales' }, { name: 'Stock', app: 'slack', host: 'hooks.slack.com' }] }),
    after: ({ base }) => ['list_connections', { base }, { connections: [{ name: 'Sales' }, { name: 'Stock' }] }],
  },
  remove_connection: {
    least: 'editor',
    input: ({ base }) => ({ base, name: 'Sales' }),
    gives: () => ({ connections: [] }),
    after: ({ base }) => ['list_connections', { base }, { connections: [] }],
  },
  add_change_webhook: {
    least: 'editor',
    input: ({ base }) => ({ base, address: 'https://hooks.example.com/more', table: 'Teas', kinds: ['added'] }),
    gives: () => ({ hook: id('l'), secret: expect.stringMatching(/^whsec_/) }),
    after: ({ base, hook }) => [
      'list_change_webhooks',
      { base },
      { hooks: [{ hook }, { host: 'hooks.example.com', kinds: ['added'] }] },
    ],
    repeats: 'It sends everything twice. list_change_webhooks shows both.',
  },
  list_change_webhooks: {
    least: 'viewer',
    input: ({ base }) => ({ base }),
    gives: ({ hook }) => ({ hooks: [{ hook, host: 'hooks.example.com', addedBy: 'Ann' }] }),
  },
  remove_change_webhook: {
    least: 'editor',
    input: ({ base, hook }) => ({ base, hook }),
    gives: () => ({}),
    after: ({ base }) => ['list_change_webhooks', { base }, { hooks: [] }],
  },
  run_ai_field: {
    least: 'editor',
    input: (s) => ({ ...teas(s), field: 'Summary', records: ['r_sencha', 'r_assam'] }),
    gives: () => ({ asked: 2, mostADay: 1000 }),
    after: ({ base }) => ['ai_waiting', { base }, { fields: [{ waiting: ['r_again', 'r_sencha', 'r_assam'] }] }],
    repeats: 'It asks anew for each record. They still wait once.',
  },
  ai_waiting: {
    least: 'viewer',
    input: ({ base }) => ({ base }),
    gives: () => ({ isOn: true, mostADay: 1000, fields: [{ field: 'f_sum', waiting: ['r_again'], problems: [] }] }),
  },
  cancel_ai: {
    least: 'editor',
    input: (s) => ({ ...teas(s), field: 'Summary' }),
    gives: () => ({ canceled: 1 }),
    after: ({ base }) => ['ai_waiting', { base }, { fields: [] }],
  },
  read_notifications: {
    least: 'anyone',
    input: () => ({}),
    gives: ({ base, notification }) => ({
      ...{ unread: 1, notifications: [{ id: notification, kind: 'mention', base, record: 'r_assam', read: false }] },
    }),
  },
  mark_notifications_read: {
    least: 'anyone',
    input: () => ({ all: true }),
    gives: () => ({ unread: 0 }),
    after: () => ['read_notifications', {}, { unread: 0, notifications: [] }],
  },
  notification_settings: {
    least: 'anyone',
    input: () => ({}),
    gives: () => ({ off: [], email: true, sendsMail: false }),
  },
  set_notification_settings: {
    least: 'anyone',
    input: () => ({ off: ['comment'] }),
    gives: () => ({ off: ['comment'], email: true }),
    after: () => ['notification_settings', {}, { off: ['comment'], email: true }],
  },
  watch_record: {
    least: 'viewer',
    input: (s) => ({ ...teas(s), record: 'r_sencha' }),
    gives: () => ({ watching: true }),
    after: (s) => ['record_comments', { ...teas(s), record: 'r_sencha' }, { watching: true }],
  },
  list_view_links: {
    least: 'editor',
    input: ({ base }) => ({ base }),
    gives: ({ link, token }) => ({
      links: [{ id: link, name: 'Teas: All records', csv: true, address: `http://localhost:4500/#view/${token}` }],
    }),
  },
  share_view: {
    least: 'editor',
    input: (s) => ({ ...teas(s), view: s.view, password: 'open sesame' }),
    gives: ({ view }) => ({ id: id('l'), view, hasPassword: true, csv: false }),
    after: ({ base, link }, made) => [
      'list_view_links',
      { base },
      { links: expect.arrayContaining([expect.objectContaining({ id: link }), made]) },
    ],
    repeats: 'It makes a second link. list_view_links shows both.',
  },
  change_view_link: {
    least: 'editor',
    input: ({ base, link }) => ({ base, link, csv: false, ends: '2099-01-31T17:00:00Z' }),
    gives: ({ link }) => ({ id: link, csv: false }),
    after: ({ base, link }) => ['list_view_links', { base }, { links: [{ id: link, csv: false }] }],
  },
  remove_view_link: {
    least: 'editor',
    input: ({ base, link }) => ({ base, link }),
    gives: ({ link }) => ({ removed: link }),
    after: ({ base }) => ['list_view_links', { base }, { links: [] }],
  },
  list_synced_tables: {
    least: 'viewer',
    input: ({ shelf }) => ({ base: shelf }),
    gives: ({ filled }) => ({
      syncs: [{ table: filled, from: 'Tea shop: Teas, All records', keeps: false, problem: null, setUpBy: 'Ann' }],
    }),
  },
  add_synced_table: {
    least: 'editor',
    input: ({ shelf, base, view }) => ({ base: shelf, name: 'More', view: { base, table: 'Teas', view }, keeps: true }),
    gives: () => ({ table: id('t'), records: 3, revision: 2 }),
    after: ({ shelf }) => ['read_records', { base: shelf, table: 'More', limit: 1 }, { count: 3 }],
  },
  change_synced_table: {
    least: 'editor',
    input: ({ shelf, filled }) => ({ base: shelf, table: filled, keeps: true }),
    gives: () => ({ updated: expect.any(String) }),
    after: ({ shelf, filled }) => ['list_synced_tables', { base: shelf }, { syncs: [{ table: filled, keeps: true }] }],
  },
  update_synced_table: {
    least: 'editor',
    input: ({ shelf, filled }) => ({ base: shelf, table: filled }),
    gives: ({ filled }) => ({ table: filled, updated: expect.any(String) }),
  },
  set_form_password: {
    least: 'editor',
    input: ({ base }) => ({ base, form: 'Ask', password: 'open sesame' }),
    gives: () => ({ form: 'm_ask', hasPassword: true }),
    after: ({ base }) => ['read_base', { base }, { forms: [{ hasPassword: true }] }],
    repeats: 'It keeps the same password under another salt.',
  },
}

let room: Awaited<ReturnType<typeof stockroom>>
beforeAll(async () => {
  room = await stockroom()
})
afterAll(() => room.end())
type Copy = Awaited<ReturnType<typeof room.copy>>

const statusFor = { ok: 200, not_allowed: 403, not_there: 404 }
/** Calls /v1 as a program does: what is in the path there, and the rest in the query or as JSON. */
function overHttp({ app }: Copy, token: string, { method, path }: Action, input: Record<string, unknown>) {
  const rest = new Map(Object.entries(input)),
    filled = path.replace(/:(\w+)/g, (_, field: string) => {
      const value = String(rest.get(field))
      rest.delete(field)
      return encodeURIComponent(value)
    })
  const query = new URLSearchParams(
    [...rest].map(([field, value]) => [field, typeof value === 'string' ? value : JSON.stringify(value)]),
  )
  return app.request(`/v1${filled}${method === 'GET' ? `?${query}` : ''}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(method === 'GET' ? {} : { body: JSON.stringify(Object.fromEntries(rest)) }),
  })
}
const isWithout = (role: Somebody) => role === 'colleague' || role === 'stranger'

test('every action has an example', () => {
  expect(actions.map(({ name }) => name).toSorted()).toEqual([...Object.keys(examples), 'edit_outcome'].toSorted())
})

describe.each(actions.filter(({ name }) => name !== 'edit_outcome'))('$name', (action) => {
  const { name, reads } = action
  if (name === 'edit_outcome') return
  const { input, gives, least, after, repeats } = examples[name]

  test('gives the same over MCP and HTTP, and Agent Access hears of it once', async () => {
    const { stock, team } = room,
      asked = input(stock)
    const mcp = await room.copy(),
      { agent: token, who } = mcp,
      before = team.people.actions.length
    const answer = await mcp.call(token, name, asked)
    expect(answer).toMatchObject(gives(stock))
    expect(team.people.actions.slice(before)).toEqual([
      expect.objectContaining({
        ...{ action: name, outcome: 'ok', person: who.id, organization: team.home, trace: null },
        item: asked.base ?? (least === 'anyone' ? answer.base : undefined),
      }),
    ])
    if (after !== undefined) {
      const [read, about, shows] = after(stock, answer)
      expect(await mcp.call(token, read, about)).toMatchObject(shows)
    }
    await mcp.close()

    const http = await room.copy(),
      heard = team.people.actions.length,
      response = await overHttp(http, token, action, asked),
      said: Answer = await response.json()
    expect({ status: response.status, said }).toMatchObject({ status: 200, said: gives(stock) })
    expect(Object.keys(said).toSorted()).toEqual(Object.keys(answer).toSorted())
    expect(team.people.actions.slice(heard)).toMatchObject([{ action: name, outcome: 'ok' }])
    await http.close()
  })

  test('works for the roles that may do it, and for nobody else', async () => {
    const { stock, team } = room
    let here = await room.copy()
    for (const role of everybody.toReversed()) {
      const { agent, reader } = await here.as(role),
        before = here.contents(),
        heard = team.people.actions.length
      const enough = least === 'anyone' || (!isWithout(role) && everybody.indexOf(role) <= everybody.indexOf(least))
      const status = async (token: string) => (await overHttp(here, token, action, input(stock))).status
      if (!reads) {
        expect([role, await status(reader)], 'A connection that may only read').toEqual([role, 403])
        expect(here.contents()).toEqual(before)
      }
      const outcome = enough ? 'ok' : isWithout(role) ? 'not_there' : 'not_allowed'
      expect([role, await status(agent)]).toEqual([role, statusFor[outcome]])
      if (!enough) expect(here.contents()).toEqual(before)
      expect(team.people.actions.slice(heard).map((done) => done.outcome)).toEqual([
        ...(reads ? [] : ['refused']),
        enough ? 'ok' : 'refused',
      ])
      if (enough && !reads) {
        await here.close()
        here = await room.copy()
      }
    }
    await here.close()
  })

  test('is safe to send again', async () => {
    const { stock } = room,
      here = await room.copy(),
      token = here.agent,
      before = here.contents()
    const asked = input(stock),
      first = await here.tool(token, name, asked),
      once = here.contents(),
      second = await here.tool(token, name, asked),
      twice = here.contents()
    expect(first.isError).toBeUndefined()
    if (reads) expect(once, 'A read changed something').toEqual(before)
    else expect(once, 'Nothing was saved').not.toEqual(before)
    if (repeats !== undefined) expect(twice, 'It no longer repeats, so remove `repeats`').not.toEqual(once)
    else {
      expect(twice).toEqual(once)
      // Text that was replaced is not found again.
      if (asked.changeId !== undefined && name !== 'replace_text')
        expect(second.structuredContent).toEqual(first.structuredContent)
    }
    await here.close()
  })
})
