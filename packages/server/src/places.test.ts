import { type RawEdit, recordsOf } from '@agent-tables/engine'
import { afterEach, expect, test } from 'vitest'
import { createTables, type MapTiles, pagePolicy, readMaps } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
function opened(maps?: MapTiles) {
  const tables = createTables({ database: ':memory:', origin, maps })
  closing.push(tables.close)
  let cookie = ''
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await tables.app.request(path, {
      method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    // biome-ignore lint/suspicious/noExplicitAny: each test reads another part of it.
    return { status: response.status, headers: response.headers, body: (await response.json()) as any }
  }
  return { send, app: tables.app }
}
const tiles = 'https://tile.example.com/{z}/{x}/{y}.png'

test('without a setting, pictures of a page come only from here', () => {
  expect(readMaps()).toBeUndefined()
  expect(readMaps('', 'Somebody')).toBeUndefined()
  expect(pagePolicy()).toContain("img-src 'self' data: blob:;")
})
test('with map tiles, pages may load pictures from that one host and nowhere else', () => {
  const policy = pagePolicy(readMaps(`${tiles}?key=a%3Bscript-src%20*`))
  expect(policy).toContain("img-src 'self' data: blob: https://tile.example.com;")
  expect(policy).toContain("script-src 'self';")
  expect(policy.match(/example\.com/g)).toHaveLength(1)
  expect(policy).not.toContain('key')
})
test.each([
  ['http://tile.example.com/{z}/{x}/{y}.png'],
  ['https://tile.example.com/{z}/{x}.png'],
  ['https://{z}.example.com/{x}/{y}.png'],
  ['https://*.example.com/{z}/{x}/{y}.png'],
  ['tile.example.com/{z}/{x}/{y}.png'],
  ["https://tile.example.com;script-src 'unsafe-inline'/{z}/{x}/{y}.png"],
])('a wrong address stops the start: %s', (address) => {
  expect(() => readMaps(address)).toThrow('has to look like https://tile.example.com/{z}/{x}/{y}.png')
})
test('the page learns where the tiles are, and who made them', async () => {
  const plain = await opened().send('GET', '/api/me'),
    set = await opened(readMaps(tiles, ' Example Maps ')).send('GET', '/api/me')
  expect(plain.body).not.toHaveProperty('maps')
  expect(set.body.maps).toEqual({ tiles, credit: 'Example Maps' })
})
test('only our own page may use the camera and the position', async () => {
  const { headers } = await opened().send('GET', '/api/me')
  const allowed = headers.get('Permissions-Policy') ?? ''
  expect(allowed).toMatch(/camera=\(?self\)?/)
  expect(allowed).toMatch(/geolocation=\(?self\)?/)
})
test('the server checks a signature and a place, whoever sends them', async () => {
  const { send } = opened()
  await send('POST', '/api/sign-up', { name: 'Ann', email: 'ann@example.com', password: 'long enough 1' })
  const { id } = (await send('POST', '/api/bases', { title: 'Deliveries' })).body
  let turn = 0
  const edit = async (...edits: readonly RawEdit[]) => {
    const { revision } = (await send('GET', `/api/bases/${id}`)).body
    return send('POST', `/api/bases/${id}/changes`, {
      changeId: `places-${++turn}`,
      baseRevision: revision,
      session: 'places-session',
      says: 'Test',
      edits,
    })
  }
  const added = await edit({
    edit: 'addTable',
    id: 't_a',
    name: 'Deliveries',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_by', name: 'Signed', kind: 'signature' },
      { id: 'f_at', name: 'Where', kind: 'location' },
    ],
  })
  expect(added.status).toBe(200)
  const record = (values: object): RawEdit => ({ edit: 'addRecords', table: 't_a', records: [{ id: 'r_1', values }] })
  for (const wrong of ['<svg onload="alert(1)">', 'ink:zzzz', `ink:${'0000'.repeat(2_001)}`, { drawn: true }])
    expect((await edit(record({ f_by: wrong }))).status).toBe(400)
  expect((await edit(record({ f_at: { latitude: 91, longitude: 0 } }))).status).toBe(400)
  expect((await edit(record({ f_by: 'ink:0a0a1010', f_at: 'Office (1.3521, 103.8198)' }))).status).toBe(200)
  const { base } = (await send('GET', `/api/bases/${id}`)).body
  expect(recordsOf(base.tables.t_a)[0]?.values).toEqual({ f_by: 'ink:0a0a1010', f_at: 'Office (1.3521, 103.8198)' })
})
