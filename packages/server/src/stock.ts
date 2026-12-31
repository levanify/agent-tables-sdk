/**
 * For tests: a small tea shop with one of everything. Each test gets a copy of its own to work on, so that what one
 * does shows nowhere else, and everything has the same ID each time.
 */
import type { Pretender } from '@agent-access/client/testing'
import type { Role } from '@agent-tables/engine'
import { crew } from './crew.ts'
import { tables } from './data/tables.ts'
import type { Clock } from './server.ts'
import type { Database } from './store.ts'
import { emptyStore, quiet, tablesFor } from './test-server.ts'

export const origin = 'http://localhost:4500'
const secret = 'only for tests, and long enough for them'
/** Time stands still, and nothing happens later by itself. */
const began = Date.now(),
  standing: Clock = { now: () => began, lookEvery: 60_000, after: () => () => undefined }
/** What the server says is whatever it is, and the tests look at it. */
export type Answer = ReturnType<typeof JSON.parse>
/** What `role` stands for: Ben with that role, Cy who works there too, or Zoe from elsewhere. */
export type Somebody = Role | 'colleague' | 'stranger'
export const everybody: readonly Somebody[] = ['owner', 'editor', 'commenter', 'viewer', 'colleague', 'stranger']
export interface Stock {
  readonly base: string
  /** Another base of Ann, with a table that is filled from the first one. */
  readonly shelf: string
  readonly filled: string
  readonly revision: number
  readonly note: string
  readonly view: string
  readonly link: string
  readonly token: string
  readonly hook: string
  readonly comment: string
  readonly change: string
  /** What was deleted: a record, as the trash calls it. */
  readonly deleted: string
  readonly notification: string
  /** A workbook with one sheet, Cups, as it is sent. */
  readonly excel: string
}

export async function stockroom() {
  const team = crew(origin),
    ann = team.join('Ann'),
    ben = team.join('Ben'),
    cy = team.join('Cy'),
    zoe = team.people.person('Zoe', team.people.organization('Elsewhere'))

  function open(database: Database) {
    const { app, close } = tablesFor({
      ...{ people: team.people, database, origin, secret, clock: standing },
      sendTo: ['hooks.example.com', 'hooks.slack.com'],
      // It never answers, so what is asked keeps waiting.
      ai: () => new Promise(() => undefined),
    })
    /** Calls MCP without a session, as Kit does. */
    async function rpc(token: string, method: string, params: object = {}, headers: Record<string, string> = {}) {
      const response = await app.request('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2025-11-25',
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      const { result, error }: Answer = await response.json()
      if (error !== undefined) throw new Error(`${method}: ${JSON.stringify(error)}`)
      return result
    }
    const tool = (token: string, name: string, input: object, headers?: Record<string, string>): Promise<Answer> =>
      rpc(token, 'tools/call', { name, arguments: input }, headers)
    /** The answer of a tool that has to work. */
    async function call(token: string, name: string, input: object): Promise<Answer> {
      const result = await tool(token, name, input)
      if (result.isError === true) throw new Error(`${name}: ${result.content[0].text}`)
      return result.structuredContent ?? JSON.parse(result.content[0].text)
    }
    /** What a page sends. */
    const page = (who: Pretender | undefined, method: string, path: string, body?: unknown) =>
      app.request(path, {
        method,
        headers: {
          Origin: origin,
          ...(who && { Cookie: who.cookie }),
          ...(body instanceof Uint8Array ? { 'X-File-Name': 'note.txt' } : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body) }),
      })
    return { app, close, rpc, tool, call, page }
  }

  async function fill(first: Database): Promise<Stock> {
    const { app, call, close } = open(first),
      agent = team.agent(ann)
    const { base } = await call(agent, 'create_base', { title: 'Tea shop' })
    let revision = 0
    const edit = async (...edits: readonly object[]) => {
      const done = await call(agent, 'edit_base', { base, revision, says: 'Set up', edits })
      revision = done.revision
      return done
    }
    await edit(
      {
        edit: 'addTable',
        id: 't_teas',
        name: 'Teas',
        fields: [
          { id: 'f_name', name: 'Name', kind: 'text' },
          { id: 'f_left', name: 'Left', kind: 'number' },
          { id: 'f_kind', name: 'Kind', kind: 'choice', options: ['Green', 'Black'] },
          { id: 'f_photo', name: 'Photo', kind: 'files' },
          { id: 'f_sum', name: 'Summary', kind: 'text', ai: { prompt: 'Sum up {Name}', when: 'hand' } },
        ],
      },
      {
        edit: 'addRecords',
        table: 'Teas',
        records: [
          { id: 'r_sencha', values: { Name: 'Sencha', Left: 3, Kind: 'Green' } },
          { id: 'r_assam', values: { Name: 'Assam', Left: 5, Kind: 'Black' } },
          { id: 'r_again', values: { Name: 'Assam', Left: 1, Kind: 'Black' } },
          { id: 'r_old', values: { Name: 'Dust', Left: 0 } },
        ],
      },
      {
        ...{ edit: 'addForm', id: 'm_ask', table: 'Teas', name: 'Ask', open: true },
        questions: [{ field: 'Name', required: true }, { field: 'Photo' }],
      },
      {
        ...{ edit: 'addWorkflow', id: 'w_sold', table: 'Teas', name: 'Sold out', when: 'pressed' },
        steps: [{ kind: 'set', values: { Left: 0 } }],
      },
      {
        ...{ edit: 'addWorkflow', id: 'w_hook', table: 'Teas', name: 'Delivery', when: 'webhook' },
        steps: [{ kind: 'add', table: 'Teas', values: { Name: '{hook.name}' } }],
      },
    )
    // Everybody undoes only their own changes, so this one is Ben's.
    await team.share(app, ann.cookie, base, ben, 'editor')
    const bens = {
      base,
      revision,
      says: 'Count again',
      edits: [{ edit: 'setValues', table: 'Teas', records: [{ id: 'r_sencha', values: { Left: 4 } }] }],
    }
    const { change } = await call(team.agent(ben), 'edit_base', bens)
    revision++
    await edit({ edit: 'deleteRecords', table: 'Teas', records: ['r_old'] })
    const comment = (await edit({ edit: 'addComment', table: 'Teas', record: 'r_sencha', text: 'Order more' })).made[0]
    const added = await call(agent, 'add_file', {
      ...{ base, table: 'Teas', record: 'r_sencha', field: 'Photo', name: 'note.txt' },
      content: Buffer.from('Leaves').toString('base64'),
    })
    revision = added.revision
    const view: string = (await call(agent, 'read_base', { base })).tables[0].views[0].id
    await call(agent, 'run_workflow', { base, workflow: 'Sold out', records: ['r_again'] })
    revision++
    const link = await call(agent, 'share_view', { base, table: 'Teas', view, csv: true })
    await call(agent, 'add_change_webhook', { base, address: 'https://hooks.example.com/changes' })
    const { hooks } = await call(agent, 'list_change_webhooks', { base })
    await call(agent, 'set_connection', {
      ...{ base, name: 'Sales', app: 'slack' },
      address: 'https://hooks.slack.com/services/T0/B0/x',
    })
    const shelf: string = (await call(agent, 'create_base', { title: 'Shelf' })).base
    const { table: filled } = await call(agent, 'add_synced_table', {
      ...{ base: shelf, name: 'Teas', view: { base, table: 'Teas', view } },
    })
    await call(agent, 'run_ai_field', { base, table: 'Teas', field: 'Summary', records: ['r_again'] })
    await edit({ edit: 'addComment', table: 'Teas', record: 'r_assam', text: `Look, <@${ben.id}>` })
    const { base: cupboard } = await call(agent, 'create_base', { title: 'Cupboard' })
    await call(agent, 'import_csv', { base: cupboard, name: 'Cups', csv: 'Cup,Size\nBlue,2\n' })
    const { excel } = await call(agent, 'export_excel', { base: cupboard, table: 'Cups' })
    const { notifications } = await call(team.agent(ben), 'read_notifications', {}),
      { items } = await call(agent, 'read_trash', { base })
    await close()
    return {
      ...{ base, shelf, filled, excel, revision, view, comment, change, link: link.id },
      token: link.address.split('/').at(-1),
      note: added.file.id,
      hook: hooks[0].hook,
      deleted: items[0].item,
      notification: notifications[0].id,
    }
  }
  const first = await emptyStore(),
    stock = await fill(first.database),
    /** All rows, as JSON for each table. */
    full = await Promise.all(tables.map((table) => first.database.one(`SELECT json_agg(t) AS rows FROM ${table} t`)))
  await first.end()

  /** A copy, where Ben is an owner until `as` gives him another role. */
  async function copy() {
    const { database, end } = await emptyStore()
    await database.transaction(async (sql) => {
      for (const [at, table] of tables.entries())
        await sql.run(
          `INSERT INTO ${table} OVERRIDING SYSTEM VALUE SELECT * FROM json_populate_recordset(NULL::${table}, $1::json)`,
          [JSON.stringify(full[at]?.rows ?? [])],
        )
      // New rows come after those.
      for (const { of } of await sql.all(
        "SELECT table_name AS of FROM information_schema.columns WHERE is_identity = 'YES'",
      ))
        await sql.all(
          `SELECT setval(pg_get_serial_sequence('${of}', 'nr'), 1 + (SELECT coalesce(max(nr), 0) FROM ${of}))`,
        )
    })
    const here = open(database)
    /** Somebody with this role, and what their agents send. */
    const as = async (role: Somebody) => {
      const who = role === 'colleague' ? cy : role === 'stranger' ? zoe : ben
      if (who === ben)
        for (const base of [stock.base, stock.shelf]) await team.share(here.app, ann.cookie, base, ben, role)
      return { who, agent: team.agent(who), reader: team.agent(who, false) }
    }
    return {
      ...here,
      ...(await as('owner')),
      ...{ as, colleague: cy, stranger: zoe },
      close: async () => {
        await here.close()
        await end()
      },
      /** Everything that is stored, but for what is only worked out from the rest. */
      contents: () => contentsOf(database),
    }
  }
  return { stock, copy, team, ann }
}
/** `crowd` says who was last seen. The others are made from the changes when somebody asks. */
const workedOut = new Set(['crowd', 'touches', 'gone', 'trails'])
/** Everything but the times. */
async function contentsOf(database: Database): Promise<Readonly<Record<string, unknown>>> {
  await quiet()
  const found: Record<string, unknown> = {}
  for (const name of tables.filter((name) => !workedOut.has(name))) {
    // A file that nothing uses is on its way out.
    const rows = await database.all(`SELECT * FROM ${name}${name === 'base_files' ? ' WHERE used' : ''} ORDER BY 1, 2`)
    found[name] = JSON.stringify(rows).replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'then')
  }
  return found
}
