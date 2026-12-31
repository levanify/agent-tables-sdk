/**
 * Every tool once, as an agent calls it over MCP and as a program does over HTTP, with the whole answer. Two shops go
 * through the same calls one after another, so a call that changes something shows in the answers to those after it.
 */
import { beforeAll, expect, test } from 'vitest'
import { filledIn, openShop, type Shop, still } from './shop.ts'
import type { Answer } from './support.ts'

const teas = { base: '{base}', table: 'Teas' },
  sencha = { ...teas, record: 'r_sencha' },
  onShelf = { base: '{shelf}', table: '{filled}' }
const text = (said: string) => Buffer.from(said).toString('base64')
/** First those that only read. What {name} stands for is in shop.ts. */
const calls: readonly (readonly [tool: string, input: object])[] = [
  ['list_bases', {}],
  ['list_bases', { text: 'TEA' }],
  ['read_base', { base: '{base}' }],
  ['export_base', { base: '{base}' }],
  ['base_history', { base: '{base}' }],
  ['base_history', { base: '{base}', before: 3 }],
  ['read_trash', { base: '{base}' }],
  ['read_record', { ...sencha, table: 't_teas' }],
  ['read_record', sencha],
  ['read_records', teas],
  [
    'read_records',
    {
      ...{ ...teas, view: '{view}', fields: ['Name', 'Left'], limit: 1, after: 1 },
      ...{ filter: { rules: [{ field: 'Left', test: 'more', value: 0 }] }, sorts: [{ field: 'Left' }] },
    },
  ],
  ['summarize_records', { ...teas, by: 'Kind', measure: { how: 'sum', field: 'Left' } }],
  ['record_history', { ...sencha, limit: 2 }],
  ['find_duplicates', { ...teas, fields: ['Name'] }],
  ['preview_replace', { ...teas, find: 'assam', replace: 'Darjeeling', fields: ['Name'] }],
  ['list_edits', { names: ['setValues'] }],
  ['list_functions', {}],
  ['export_csv', { ...teas, view: '{view}' }],
  ['read_file', { base: '{base}', file: '{note}' }],
  ['record_comments', sencha],
  ['try_workflow', { base: '{base}', workflow: 'Sold out', record: 'r_sencha' }],
  ['workflow_runs', { base: '{base}', workflow: 'Sold out' }],
  ['list_connections', { base: '{base}' }],
  ['list_change_webhooks', { base: '{base}' }],
  ['ai_waiting', { base: '{base}' }],
  ['read_notifications', {}],
  ['notification_settings', {}],
  ['list_view_links', { base: '{base}' }],
  ['list_synced_tables', { base: '{shelf}' }],
  ['edit_outcome', { base: '{base}', operationKey: 'never used' }],
  // And those that change something.
  [
    'replace_text',
    { ...{ ...teas, revision: '{revision}', find: 'Sencha', matchCase: true, whole: true }, replace: 'Gyokuro' },
  ],
  ['create_base', { title: 'Cups' }],
  ['rename_base', { base: '{base}', title: 'Tea house' }],
  ['duplicate_base', { base: '{base}', title: 'Copy' }],
  [
    'import_base',
    {
      title: 'Came in',
      file: {
        ...{ kind: 'agent-tables-base', version: 1, title: 'Cups' },
        base: { tables: {}, comments: {}, forms: {}, dashboards: {}, workflows: {} },
      },
    },
  ],
  ['undo_change', { base: '{base}', change: '{change}', changeId: 'undo-1' }],
  ['undo_change', { base: '{base}', change: '{bens}', changeId: 'undo-1' }],
  ['bring_back', { base: '{base}', items: ['{deleted}'], changeId: 'back-1' }],
  [
    'edit_base',
    {
      ...{ base: '{base}', revision: '{revision}', says: 'Sold two', operationKey: 'sold' },
      edits: [
        { edit: 'setValues', table: 'Teas', records: [{ id: 'r_assam', values: { Left: 2 } }] },
        { edit: 'addRecords', table: 'Teas', records: [{ id: 'r_oolong', values: { Name: 'Oolong' } }] },
      ],
    },
  ],
  ['edit_outcome', { base: '{base}', operationKey: 'sold' }],
  ['import_csv', { base: '{base}', name: 'Cups', csv: 'Cup,Size\nBlue,2\n', changeId: 'csv-1' }],
  ['import_excel', { base: '{base}', excel: '{excel}', changeId: 'excel-1' }],
  ['import_records', { ...teas, csv: 'Tea,Left\nGyokuro,9\nLapsang,1\n', columns: { Tea: 'Name' }, match: 'Name' }],
  ['add_file', { ...sencha, field: 'Photo', name: 'leaf.txt', content: text('A leaf'), changeId: 'file-1' }],
  ['add_comment_file', { ...sencha, text: 'See', replyTo: '{comment}', name: 'bill.txt', content: text('4.50') }],
  ['run_workflow', { base: '{base}', workflow: 'Sold out', records: ['r_sencha'] }],
  ['export_excel', { base: '{cups}', table: 'Cups' }],
  ['make_webhook', { base: '{base}', workflow: 'Delivery' }],
  ['set_secret_header', { base: '{base}', host: '{host}', name: 'Authorization', value: 'Bearer hidden' }],
  ['set_connection', { base: '{base}', name: 'Stock', app: 'slack', address: 'http://{host}/services/T0/B0/y' }],
  ['remove_connection', { base: '{base}', name: 'Sales' }],
  ['add_change_webhook', { base: '{base}', address: 'http://{host}/more', table: 'Cups', kinds: ['deleted'] }],
  ['remove_change_webhook', { base: '{base}', hook: '{hook}' }],
  ['run_ai_field', { ...teas, field: 'Summary', records: ['r_sencha', 'r_assam'] }],
  ['ai_waiting', { base: '{base}' }],
  ['cancel_ai', { ...teas, field: 'Summary' }],
  ['mark_notifications_read', { all: true }],
  ['set_notification_settings', { off: ['comment'] }],
  ['watch_record', sencha],
  ['share_view', { ...teas, view: '{view}', password: 'open sesame' }],
  ['change_view_link', { base: '{base}', link: '{link}', csv: false, ends: '2099-01-31T17:00:00Z' }],
  ['remove_view_link', { base: '{base}', link: '{link}' }],
  ['add_synced_table', { base: '{shelf}', name: 'More', view: { ...teas, view: '{view}' }, keeps: true }],
  ['change_synced_table', { ...onShelf, keeps: true }],
  ['update_synced_table', onShelf],
  ['set_form_password', { base: '{base}', form: 'Ask', password: 'open sesame' }],
  ['restore_version', { base: '{base}', revision: 1, changeId: 'restore-1' }],
  ['read_base', { base: '{base}' }],
]

interface Route {
  readonly method: string
  readonly path: string
}
let shops: readonly [mcp: Shop, http: Shop]
let routes: ReadonlyMap<string, Route>
let schemas: ReadonlyMap<string, Answer>
beforeAll(async () => {
  const opened = [await openShop(), await openShop()] as const
  shops = [opened[0].shop, opened[1].shop]
  const { paths }: Answer = await (await shops[1].here.fetch('/v1/openapi.json')).json()
  routes = new Map(
    Object.entries(paths).flatMap(([path, methods]) =>
      Object.entries(methods as Record<string, Answer>).map(([method, { operationId }]) => [
        String(operationId),
        { method: method.toUpperCase(), path },
      ]),
    ),
  )
  const { result }: Answer = await rpc('tools/list')
  schemas = new Map(result.tools.map((tool: Answer) => [tool.name, tool.inputSchema]))
  return async () => {
    for (const { close } of opened) await close()
  }
})

const post = ({ here, key }: Shop, method: string, params: object) =>
  here.fetch('/mcp', {
    method: 'POST',
    headers: {
      ...{ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      ...{ Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' },
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
const rpc = async (method: string, params: object = {}): Promise<Answer> =>
  (await post(shops[0], method, params)).json()
async function overMcp(shop: Shop, name: string, input: object) {
  const response = await post(shop, 'tools/call', {
    name,
    arguments: JSON.parse(filledIn(shop, JSON.stringify(input))),
  })
  return {
    status: response.status,
    type: response.headers.get('Content-Type'),
    said: still(shop, await response.text()),
  }
}
async function overHttp(shop: Shop, { method, path }: Route, input: object) {
  const rest = new Map(Object.entries(JSON.parse(filledIn(shop, JSON.stringify(input))) as object))
  const filled = path.replace(/\{(\w+)\}/g, (_, field: string) => {
    const value = String(rest.get(field))
    rest.delete(field)
    return encodeURIComponent(value)
  })
  const query = new URLSearchParams(
    [...rest].map(([field, value]) => [field, typeof value === 'string' ? value : JSON.stringify(value)]),
  )
  const response = await shop.here.fetch(`/v1${filled}${method === 'GET' && query.size > 0 ? `?${query}` : ''}`, {
    method,
    headers: { Authorization: `Bearer ${shop.key}` },
    ...(method === 'GET' ? {} : { body: JSON.stringify(Object.fromEntries(rest)) }),
  })
  return {
    ...{ status: response.status, type: response.headers.get('Content-Type') },
    ...{ cache: response.headers.get('Cache-Control'), said: still(shop, await response.text()) },
  }
}

test('there is a call for every tool, and every tool has an address', () => {
  expect([...new Set(calls.map(([name]) => name))].toSorted()).toEqual([...routes.keys()].toSorted())
})
/** The version is another one with each release. */
const pretty = (said: unknown) =>
  `${JSON.stringify(said, null, 1).replace(/"version": "\d+\.\d+\.\d+"/, '"version": "{version}"')}\n`
test('what a client reads before it calls stays the same', async () => {
  const hello = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
  await expect(pretty(await rpc('initialize', hello))).toMatchFileSnapshot('answers/mcp-initialize.txt')
  await expect(pretty(await rpc('tools/list'))).toMatchFileSnapshot('answers/mcp-tools.txt')
  await expect(pretty(await rpc('resources/list'))).toMatchFileSnapshot('answers/mcp-resources.txt')
})
test('the description of the HTTP API stays the same', async () => {
  const said: Answer = await (await shops[1].here.fetch('/v1/openapi.json')).json()
  // A field is described as the tool describes it, which is in the file above.
  const short = JSON.parse(JSON.stringify(said), function (this: Answer, name: string, value: Answer) {
    if (value?.operationId === undefined) return value
    const known = JSON.stringify(schemas.get(value.operationId)?.properties ?? {}),
      isKnown = (field: string, schema: object) =>
        JSON.stringify(JSON.parse(known)[field]) === JSON.stringify(schema) ? 'as in the tool' : schema
    for (const one of value.parameters) {
      if (one.schema !== undefined) one.schema = isKnown(one.name, one.schema)
      else one.content['application/json'].schema = isKnown(one.name, one.content['application/json'].schema)
    }
    const { properties = {} } = value.requestBody?.content['application/json'].schema ?? {}
    for (const field of Object.keys(properties)) properties[field] = isKnown(field, properties[field])
    return name === '' ? said : value
  }) as object
  await expect(pretty(short)).toMatchFileSnapshot('answers/openapi.txt')
})
test.each(calls.map(([name, input], at) => ({ at: at + 1, name, input })))('$at $name', async ({ name, input }) => {
  const [first, second] = shops,
    route = routes.get(name) ?? { method: '', path: '' },
    mcp = await overMcp(first, name, input),
    http = await overHttp(second, route, input)
  const { result, ...frame }: Answer = JSON.parse(mcp.said),
    { structuredContent, content, ...around }: Answer = result
  // What is the same in all of them is said once, so that a difference stands out.
  const isSame = JSON.stringify(structuredContent) === http.said,
    isText = content.length === 1 && content[0].text === JSON.stringify(structuredContent)
  expect({
    input,
    http: { ...http, said: JSON.parse(http.said) },
    mcp: {
      ...{ status: mcp.status, type: mcp.type, ...frame, ...around },
      structuredContent: isSame ? 'the same as over HTTP' : structuredContent,
      content: isText ? 'the same as text' : content,
    },
  }).toMatchSnapshot()
})
