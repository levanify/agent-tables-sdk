/** No other spelling of an address reaches a route or goes around a check, and no secret of an address is in the log. */
import { inspect } from 'node:util'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { examples } from '../action-examples.ts'
import { actions } from '../actions/index.ts'
import { company } from '../crash/support.ts'
import { origin, stockroom } from '../stock.ts'

let room: Awaited<ReturnType<typeof stockroom>>
beforeAll(async () => {
  room = await stockroom()
})
afterEach(() => vi.restoreAllMocks())

test('an address in another spelling is not there, for whoever asks', async () => {
  const { app, close, agent, who } = await room.copy()
  const program = { Authorization: `Bearer ${agent}` },
    page = { Cookie: who.cookie, Origin: origin }
  const statuses = async (path: string, headers: Record<string, string>) => {
    const ask = async (more: Record<string, string>, method = 'GET') =>
      (await app.request(new Request(`${origin}${path}`, { method, headers: more }))).status
    return [await ask({}), await ask(headers), await ask(headers, 'POST')]
  }
  expect((await app.request('/v1/bases', { headers: program })).status).toBe(200)
  expect((await app.request('/api/bases', { headers: page })).status).toBe(200)
  const others = {
    program: ['/V1/bases', '/v1/Bases', '/v1//bases', '//v1/bases', '/%761/bases', '/v1%2Fbases', '/v1/bases/'],
    page: ['/API/bases', '/api//bases', '//api/bases', '/%61pi/bases', '/api%2Fbases', '/api/bases/', '/api;/bases'],
    mcp: ['/MCP', '/mcp/', '//mcp', '/%6Dcp'],
    signingIn: ['/ACCESS/signin', '//access/signin', '/%61ccess/signin', '/access%2Fsignin'],
  }
  for (const [kind, paths] of Object.entries(others))
    for (const path of paths)
      for (const status of await statuses(path, kind === 'program' || kind === 'mcp' ? program : page))
        expect([401, 403, 404], path).toContain(status)
  await close()
})
test('a page on another site changes nothing with a cookie, however it spells the address', async () => {
  const here = await room.copy(),
    headers = { Cookie: here.who.cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' }
  const bases = async () => (await here.page(here.who, 'GET', '/api/bases')).text(),
    before = await bases()
  for (const path of [
    '/api/bases',
    '/API/bases',
    '/api//bases',
    '/%61pi/bases',
    '/api/../api/bases',
    '/x/%2e%2e/api/bases',
  ])
    expect([403, 404], path).toContain(
      (await here.app.request(new Request(`${origin}${path}`, { method: 'POST', headers, body: '{"title":"Theirs"}' })))
        .status,
    )
  expect(await bases()).toBe(before)
  await here.close()
})
test('the secret in the address of a webhook or a shared view is not in the log', async () => {
  const { fetch, database, stop } = await company(),
    said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await database.close()
  for (const [method, path] of [
    ['POST', '/v1/hooks/a_1/w_1/very-secret-words'],
    ['GET', '/api/views/very-secret-words'],
    ['GET', '/api/views/very-secret-words/csv'],
  ] as const)
    expect((await fetch(path, { method })).status, path).toBe(500)
  const lines = said.mock.calls.map((all) => all.map((one) => inspect(one, { depth: 9 })).join(' '))
  expect(lines.filter((line) => line.includes('/v1/hooks/a_1/w_1/... failed:'))).toHaveLength(1)
  expect(lines.filter((line) => line.includes('/api/views/... failed:'))).toHaveLength(2)
  expect(lines.join('\n')).not.toContain('very-secret-words')
  await stop().catch(() => undefined)
})
test.each(actions.filter(({ name }) => name !== 'edit_outcome'))(
  'what $name gives is what it promises',
  async (action) => {
    const { name } = action
    if (name === 'edit_outcome') return
    const said = vi.spyOn(console, 'error'),
      { call, agent, close } = await room.copy()
    // An answer that does not fit its schema is sent, with a line in the log.
    await call(agent, name, examples[name].input(room.stock))
    await close()
    expect(said.mock.calls).toEqual([])
  },
)
