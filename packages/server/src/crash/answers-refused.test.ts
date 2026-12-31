/**
 * What is answered at the edge: to requests that are wrong, from the wrong place, or without the right to ask. Nothing
 * in the shop changes here, so each of them stands on its own. At the end the shop has to be as it was.
 */
import { beforeAll, expect, test } from 'vitest'
import { ask, type Question, type Shop, shop } from './shop.ts'
import { forAll } from './support.ts'

const at = '/api/bases/{base}',
  v1 = '/v1/bases/{base}',
  form = '/api/forms/{base}/m_ask',
  view = '/api/views/{token}',
  noBase = 'a_000000000000000000000000'
const nobody = { as: 'nobody', headers: { Origin: 'http://localhost:4500' } } as const,
  agent = { as: 'agent' } as const,
  json = { 'Content-Type': 'application/json' }
const large = (megabytes: number) => ' '.repeat(megabytes * 1024 * 1024 + 1)
const session = 'a page in a test',
  edit = { edit: 'setValues', table: 'Teas', records: [{ id: 'r_sencha', values: { Left: 3 } }] },
  change = { changeId: 'change-12345678', session, says: 'Sell one', baseRevision: '{revision}', edits: [edit] },
  edits = { revision: '{revision}', says: 'Sell one', edits: [edit] }
const query = (fields: object) =>
  new URLSearchParams(
    Object.entries(fields).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)]),
  )

type Asked = readonly [about: string, method: string, path: string, question?: Question]
const asked: readonly Asked[] = [
  // Who asks, and from where.
  ['a page without a session', 'GET', '/api/bases', nobody],
  ['a page with a session that is not known', 'GET', '/api/bases', { as: 'nobody', headers: { Cookie: 'a=b' } }],
  ['a write without an Origin', 'POST', '/api/bases', { as: 'nobody', sends: { title: 'x' } }],
  ['a write from another site', 'POST', '/api/bases', { headers: { Origin: 'https://evil.example' }, sends: {} }],
  ['a read from another site', 'GET', '/api/bases', { headers: { Origin: 'https://evil.example' } }],
  ['a page with the key of an agent', 'GET', '/api/bases', agent],
  ['signing out from another site', 'POST', '/access/signout', { headers: { Origin: 'https://evil.example' } }],
  ['a program without a key', 'GET', '/v1/bases', { as: 'nobody' }],
  ['a program with a key that is not known', 'GET', '/v1/bases', { headers: { Authorization: 'Bearer nope' } }],
  ['a program with another kind of key', 'GET', '/v1/bases', { headers: { Authorization: 'Basic YTpi' } }],
  ['a program with the session of a page', 'GET', '/v1/bases'],
  [
    'a program from another site',
    'GET',
    '/v1/functions?x=1',
    { ...agent, headers: { Origin: 'https://evil.example' } },
  ],
  ['a write of an agent that only reads', 'POST', `${v1}/rename`, { as: 'reader', sends: { title: 'x' } }],
  [
    'a preview of an agent that only reads',
    'POST',
    `${v1}/import-records`,
    { as: 'reader', sends: { table: 'Teas', csv: 'Name\nx\n', preview: true } },
  ],
  [
    'sharing to the internet without that right',
    'POST',
    `${v1}/links`,
    { as: 'reader', sends: { table: 'Teas', view: '{view}' } },
  ],
  ['the edit of a viewer', 'POST', `${at}/changes`, { as: 'cy', sends: change }],
  ['the edit of a stranger', 'POST', `${at}/changes`, { as: 'zoe', sends: change }],
  ['a base of others', 'GET', at, { as: 'zoe' }],
  ['a base that is not there', 'GET', `/api/bases/${noBase}`],
  ['a base that is no ID', 'GET', '/api/bases/%00'],
  ['deleting what somebody else owns', 'DELETE', at, { as: 'ben' }],
  ['bringing back what is not deleted', 'POST', `${at}/bring-back`],
  ['a line to a base of others', 'GET', `${at}/live`, { as: 'zoe' }],
  ['a line without a session', 'GET', `${at}/live`, nobody],
  ['a line from a revision that is no number', 'GET', `${at}/live?after=soon`],

  // Bodies of a page.
  ['no body', 'POST', '/api/bases'],
  ['an empty body', 'POST', '/api/bases', { headers: json, sends: '' }],
  ['a body that is no JSON', 'POST', '/api/bases', { headers: json, sends: '{"title":' }],
  ['a list for an object', 'POST', '/api/bases', { sends: [] }],
  ['null', 'POST', '/api/bases', { sends: 'null' }],
  ['a field that is missing', 'POST', '/api/bases', { sends: {} }],
  ['a field that nobody knows', 'POST', '/api/bases/import', { sends: { nobody: 'knows' } }],
  ['the wrong type', 'POST', '/api/bases', { sends: { title: 5 } }],
  ['only spaces', 'POST', '/api/bases', { sends: { title: '   ' } }],
  ['a text that is too long', 'PATCH', at, { sends: { title: 'x'.repeat(201) } }],
  ['an organization that somebody is not in', 'POST', '/api/bases', { sends: { title: 'x', organization: 'org_9' } }],
  ['a body that is too large', 'POST', '/api/bases', { sends: large(12) }],
  ['a file of a base that is none', 'POST', '/api/bases/import', { sends: { kind: 'other' } }],
  ['a change without edits', 'POST', `${at}/changes`, { sends: { ...change, edits: [] } }],
  ['a change with a short ID', 'POST', `${at}/changes`, { sends: { ...change, changeId: 'short' } }],
  [
    'a change with an edit that is not there',
    'POST',
    `${at}/changes`,
    { sends: { ...change, edits: [{ edit: 'nope' }] } },
  ],
  [
    'a change of what is not there',
    'POST',
    `${at}/changes`,
    { sends: { ...change, edits: [{ ...edit, table: 'Nope' }] } },
  ],
  [
    'a change that changes nothing',
    'POST',
    `${at}/changes`,
    { sends: { ...change, edits: [{ ...edit, records: [{ id: 'r_sencha', values: { Left: 4 } }] }] } },
  ],
  ['a change on an old revision', 'POST', `${at}/changes`, { sends: { ...change, baseRevision: 1 } }],
  ['a change on a revision that is still to come', 'POST', `${at}/changes`, { sends: { ...change, baseRevision: -1 } }],
  ['undoing what is not there', 'POST', `${at}/undo`, { sends: { changeId: 'undo-12345678', session, undoes: 'h_0' } }],
  [
    'undoing what somebody else did',
    'POST',
    `${at}/undo`,
    { sends: { changeId: 'undo-12345678', session, undoes: '{bens}' } },
  ],
  [
    'restoring the version of now',
    'POST',
    `${at}/restore`,
    { sends: { changeId: 'restore-12345678', revision: '{revision}' } },
  ],
  [
    'pressing on a record that is not there',
    'POST',
    `${at}/press`,
    { sends: { workflow: 'w_sold', records: ['r_nope'] } },
  ],
  ['pressing nothing', 'POST', `${at}/press`, { sends: { workflow: 'w_sold', records: [] } }],
  ['pressing what a webhook sets off', 'POST', `${at}/press`, { sends: { workflow: 'w_hook', records: [] } }],
  [
    'a header for a host that is not allowed',
    'POST',
    `${at}/secrets`,
    { sends: { host: 'evil.example', name: 'A', value: 'b' } },
  ],
  ['a header with a line break', 'POST', `${at}/secrets`, { sends: { host: '{host}', name: 'A', value: 'b\r\nc' } }],
  ['removing a connection that is not there', 'POST', `${at}/connections/remove`, { sends: { name: 'Nope' } }],
  ['sharing with nobody', 'POST', `${at}/sharing`, { sends: { principal: '', role: 'viewer' } }],
  [
    'sharing with a role that is not there',
    'POST',
    `${at}/sharing`,
    { sends: { principal: 'member:{home}:{zoe}', role: 'king' } },
  ],
  ['taking out the last owner', 'DELETE', `${at}/sharing`, { sends: { principal: 'member:{home}:usr_0002' } }],
  [
    'a field too much where that is refused',
    'POST',
    `${at}/links`,
    { sends: { table: 'Teas', view: '{view}', nobody: 'knows' } },
  ],

  // Queries and paths of a page.
  ['a number in a query that is none', 'GET', `${at}/history?before=x`],
  ['a number in a query that is negative', 'GET', `${at}/history?before=-1`],
  ['a number in a query that is not whole', 'GET', `${at}/history?before=1.5`],
  ['a number in a query that is empty', 'GET', `${at}/history?before=`],
  ['a number in a query that is there twice', 'GET', `${at}/history?before=2&before=3`],
  ['a table that is not there', 'GET', `${at}/tables/Nope/csv`],
  ['a view that is not there', 'GET', `${at}/tables/Teas/csv?view=Nope`],
  ['a record that is not there', 'GET', `${at}/tables/Teas/records/r_nope/history`],
  ['a file that is not there', 'GET', `${at}/files/x_nope`],
  ['a file that is known already', 'GET', `${at}/files/{note}`, { headers: { 'If-None-Match': '"{leaves}"' } }],
  ['a part of a file', 'GET', `${at}/files/{note}`, { headers: { Range: 'bytes=0-1' } }],
  ['a file without a name', 'POST', `${at}/changes/`, { sends: change }],
  ['an address that is not there', 'GET', '/api/nope'],
  ['a slash at the end', 'GET', '/api/bases/'],
  ['two slashes', 'GET', '/api//bases'],
  ['other letters', 'GET', '/API/bases'],
  ['an address outside of all', 'GET', '/nope', nobody],
  ['the address of the page', 'GET', '/', nobody],

  // Methods.
  ['HEAD of the health', 'HEAD', '/healthz', nobody],
  ['HEAD of a page', 'HEAD', '/api/bases'],
  ['HEAD of a program', 'HEAD', '/v1/bases', agent],
  ['OPTIONS of a page', 'OPTIONS', '/api/bases'],
  [
    'OPTIONS from another site',
    'OPTIONS',
    '/v1/bases',
    { as: 'nobody', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } },
  ],
  ['OPTIONS of a program', 'OPTIONS', '/v1/bases', agent],
  ['PUT of a page', 'PUT', '/api/bases', { sends: { title: 'x' } }],
  ['DELETE of a program', 'DELETE', v1, agent],
  ['PATCH of the health', 'PATCH', '/healthz', nobody],

  // Bodies and queries of a program.
  ['a program with no body', 'POST', '/v1/bases', agent],
  ['a program with a body that is no JSON', 'POST', '/v1/bases', { ...agent, sends: 'title=x' }],
  ['a program with a list', 'POST', '/v1/bases', { ...agent, sends: [] }],
  ['a program without a field', 'POST', '/v1/bases', { ...agent, sends: {} }],
  [
    'a program with a field that nobody knows',
    'POST',
    '/v1/bases',
    { ...agent, sends: { title: 'x', nobody: 'knows' } },
  ],
  ['a program with two mistakes', 'POST', `${v1}/edits`, { ...agent, sends: { revision: 'one', nobody: 'knows' } }],
  ['a program with a body that is too large', 'POST', '/v1/bases', { ...agent, sends: large(12) }],
  [
    'a program that names another base in its body',
    'POST',
    `${v1}/rename`,
    { ...agent, sends: { base: '{shelf}', title: '' } },
  ],
  ['a program with an old revision', 'POST', `${v1}/edits`, { ...agent, sends: { ...edits, revision: 1 } }],
  [
    'a program with an edit that is not there',
    'POST',
    `${v1}/edits`,
    { ...agent, sends: { ...edits, edits: [{ edit: 'nope' }] } },
  ],
  [
    'a program with an edit that is not right',
    'POST',
    `${v1}/edits`,
    { ...agent, sends: { ...edits, edits: [{ ...edit, records: 5 }] } },
  ],
  [
    'a program with a choice that is not there',
    'POST',
    `${v1}/edits`,
    { ...agent, sends: { ...edits, edits: [{ ...edit, records: [{ id: 'r_sencha', values: { Kind: 'Blue' } }] }] } },
  ],
  [
    'a list and a filter in a query',
    'GET',
    `${v1}/records?${query({ table: 'Teas', fields: ['Name'], limit: 1, filter: { rules: [{ field: 'Left', test: 'more', value: 1 }] } })}`,
    agent,
  ],
  ['a list in a query that is only a text', 'GET', `${v1}/records?${query({ table: 'Teas', fields: 'Name' })}`, agent],
  ['a list in a query that is cut off', 'GET', `${v1}/records?table=Teas&fields=%5B%22Name%22`, agent],
  ['a number in quotes in a query', 'GET', `${v1}/records?table=Teas&limit=%221%22`, agent],
  ['a number in a query that is too large', 'GET', `${v1}/records?table=Teas&limit=100000`, agent],
  ['a text in a query that looks like a number', 'GET', `${v1}/records?table=5`, agent],
  ['a field in a query that nobody knows', 'GET', `${v1}/records?table=Teas&nobody=knows`, agent],
  ['a field in a query that is there twice', 'GET', `${v1}/records?table=Teas&table=Nope&limit=1`, agent],
  ['a field in a query that is missing', 'GET', `${v1}/records`, agent],
  ['a field of the path in a query', 'GET', `${v1}?base={shelf}`, agent],
  ['a base of others for a program', 'GET', `/v1/bases/${noBase}`, agent],
  ['a record of a path with odd letters', 'GET', `${v1}/records/Teas/${encodeURIComponent('r_ä/b c')}`, agent],
  ['a key that was never used', 'GET', `${v1}/outcome?operationKey=1`, agent],
  ['an address for programs that is not there', 'GET', '/v1/nope', agent],
  ['an address for programs that is not there, without a key', 'GET', '/v1/nope', { as: 'nobody' }],
  ['the description, for everybody', 'HEAD', '/v1/openapi.json', { as: 'nobody' }],

  // What is open to people without an account.
  ['a webhook with a wrong secret', 'POST', '/v1/hooks/{base}/w_hook/wrong', { as: 'nobody', sends: {} }],
  ['a webhook with no JSON', 'POST', '/v1/hooks/{base}/w_hook/{secret}', { as: 'nobody', sends: 'name=x' }],
  ['a webhook with too much', 'POST', '/v1/hooks/{base}/w_hook/{secret}', { as: 'nobody', sends: large(0.3) }],
  ['a webhook that is read', 'GET', '/v1/hooks/{base}/w_hook/{secret}', { as: 'nobody' }],
  ['a form that is not there', 'GET', '/api/forms/{base}/m_nope', nobody],
  ['a form without what is needed', 'POST', form, { ...nobody, sends: { answers: {} } }],
  ['a form without answers', 'POST', form, { ...nobody, sends: {} }],
  ['a form with too much', 'POST', form, { ...nobody, sends: large(2) }],
  [
    'a form sent from another site',
    'POST',
    form,
    { as: 'nobody', headers: { Origin: 'https://evil.example' }, sends: { answers: {} } },
  ],
  ['a file for a question that takes none', 'POST', `${form}/files/f_name`, { ...nobody, sends: 'x' }],
  ['a file of nothing', 'POST', `${form}/files/f_photo`, { ...nobody, sends: '' }],
  ['a link that is not there', 'GET', '/api/views/nope', nobody],
  ['a password that is too long', 'POST', `${view}/open`, { ...nobody, sends: { password: 'x'.repeat(201) } }],
  ['a password with too much around it', 'POST', `${view}/open`, { ...nobody, sends: large(0.1) }],
  ['a file that a link does not show', 'GET', `${view}/files/x_nope`, nobody],
]

const accepts = { ...json, Accept: 'application/json, text/event-stream' },
  call = (method: string, params?: object, id: unknown = 1) => ({
    jsonrpc: '2.0',
    id,
    method,
    ...(params && { params }),
  }),
  tool = (name: string, args?: unknown) =>
    call('tools/call', { name, ...(args === undefined ? {} : { arguments: args }) }),
  mcp = (sends: object | string, headers: Record<string, string> = {}): Question => ({
    ...agent,
    headers: { ...accepts, ...headers },
    sends,
  }),
  hello = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
const overMcp: readonly Asked[] = [
  ['no key', 'POST', '/mcp', { as: 'nobody', headers: accepts, sends: call('tools/list') }],
  [
    'a key that is not known',
    'POST',
    '/mcp',
    { as: 'nobody', headers: { ...accepts, Authorization: 'Bearer nope' }, sends: call('tools/list') },
  ],
  ['another site', 'POST', '/mcp', mcp(call('tools/list'), { Origin: 'https://evil.example' })],
  ['our own page', 'POST', '/mcp', mcp(call('ping'), { Origin: 'http://localhost:4500' })],
  ['GET', 'GET', '/mcp', { ...agent, headers: { Accept: 'text/event-stream' } }],
  ['DELETE', 'DELETE', '/mcp', agent],
  ['OPTIONS', 'OPTIONS', '/mcp', { as: 'nobody', headers: { Origin: 'https://evil.example' } }],
  ['HEAD', 'HEAD', '/mcp', agent],
  ['a slash at the end', 'POST', '/mcp/', mcp(call('ping'))],
  ['an empty body', 'POST', '/mcp', mcp('')],
  ['no JSON', 'POST', '/mcp', mcp('{"jsonrpc":')],
  ['no message', 'POST', '/mcp', mcp({ hello: 'there' })],
  ['too much', 'POST', '/mcp', mcp(large(12))],
  ['the wrong kind of content', 'POST', '/mcp', mcp(call('ping'), { 'Content-Type': 'text/plain' })],
  ['an answer that cannot be read', 'POST', '/mcp', mcp(call('ping'), { Accept: 'text/html' })],
  ['only JSON is read', 'POST', '/mcp', mcp(call('ping'), { Accept: 'application/json' })],
  ['a version that is not there', 'POST', '/mcp', mcp(call('ping'), { 'MCP-Protocol-Version': '1999-01-01' })],
  ['an older version', 'POST', '/mcp', mcp(call('ping'), { 'MCP-Protocol-Version': '2025-03-26' })],
  ['hello of an older client', 'POST', '/mcp', mcp(call('initialize', { ...hello, protocolVersion: '2024-11-05' }))],
  [
    'hello of a client from the future',
    'POST',
    '/mcp',
    mcp(call('initialize', { ...hello, protocolVersion: '2999-01-01' })),
  ],
  ['a notification', 'POST', '/mcp', mcp({ jsonrpc: '2.0', method: 'notifications/initialized' })],
  ['two at once', 'POST', '/mcp', mcp([call('ping', undefined, 1), call('ping', undefined, 'two')])],
  ['a method that is not there', 'POST', '/mcp', mcp(call('nope/nope'))],
  ['prompts, which are not there', 'POST', '/mcp', mcp(call('prompts/list'))],
  ['a resource that is not there', 'POST', '/mcp', mcp(call('resources/read', { uri: 'ui://nope' }))],
  ['a tool that is not there', 'POST', '/mcp', mcp(tool('nope', {}))],
  ['a tool without arguments', 'POST', '/mcp', mcp(tool('list_bases'))],
  ['a tool with a text for arguments', 'POST', '/mcp', mcp(tool('list_bases', 'all'))],
  ['a tool without a name', 'POST', '/mcp', mcp(call('tools/call', { arguments: {} }))],
  ['a tool with a field that nobody knows', 'POST', '/mcp', mcp(tool('list_bases', { nobody: 'knows' }))],
  ['a tool with a field that is missing', 'POST', '/mcp', mcp(tool('read_base', {}))],
  ['a tool with the wrong type', 'POST', '/mcp', mcp(tool('read_base', { base: 5 }))],
  ['a tool with a number as text', 'POST', '/mcp', mcp(tool('base_history', { base: '{base}', before: '3' }))],
  ['a tool on a base of others', 'POST', '/mcp', mcp(tool('read_base', { base: noBase }))],
  ['a tool on an old revision', 'POST', '/mcp', mcp(tool('edit_base', { base: '{base}', ...edits, revision: 1 }))],
  [
    'a tool with an edit that is not there',
    'POST',
    '/mcp',
    mcp(tool('edit_base', { base: '{base}', ...edits, edits: [{ edit: 'nope' }] })),
  ],
  [
    'a write of an agent that only reads',
    'POST',
    '/mcp',
    { ...mcp(tool('rename_base', { base: '{base}', title: 'x' })), as: 'reader' },
  ],
  ['undoing what somebody else did', 'POST', '/mcp', mcp(tool('undo_change', { base: '{base}', change: '{bens}' }))],
  ['an ID of 0', 'POST', '/mcp', mcp(call('ping', undefined, 0))],
]

let tea: Shop
beforeAll(async () => {
  const [opened, end] = await forAll(shop)
  tea = opened
  return end
})
/** A long body says nothing more than its length does. */
const short = ({ sends, ...rest }: Question = {}) => ({
  ...rest,
  ...(sends === undefined
    ? {}
    : { sends: typeof sends === 'string' && sends.length > 100 ? `${sends.length} letters` : sends }),
})
test.each(asked.map(([about, ...rest]) => ({ about, rest })))(
  'HTTP: $about',
  async ({ rest: [method, path, question] }) => {
    expect({
      asked: `${method} ${path}`,
      ...short(question),
      answer: await ask(tea, method, path, question),
    }).toMatchSnapshot()
  },
)
test.each(overMcp.map(([about, ...rest]) => ({ about, rest })))(
  'MCP: $about',
  async ({ rest: [method, path, question] }) => {
    expect({
      asked: `${method} ${path}`,
      ...short(question),
      answer: await ask(tea, method, path, question),
    }).toMatchSnapshot()
  },
)
test('nothing of this changed anything', async () => {
  const { here, known } = tea
  const bases = (await here.page('ann')('GET', '/api/bases')).body.bases
  expect(bases.map((one: { title: string }) => one.title).toSorted()).toEqual(['Cupboard', 'Shelf', 'Tea shop'])
  expect((await here.page('ann')('GET', `/api/bases/${known.base}`)).body.revision).toBe(Number(known.revision))
})
test('every answer has the headers that keep a browser safe', async () => {
  const headers = async (path: string) => Object.fromEntries((await tea.here.fetch(path)).headers)
  expect({
    'something for everybody': await headers('/healthz'),
    'a page without a session': await headers('/api/bases'),
    'a program without a key': await headers('/v1/bases'),
    'the page of a form, which others may frame': await headers('/form/a_1/m_1'),
    'an address that is not there': await headers('/nope'),
  }).toMatchSnapshot()
})
