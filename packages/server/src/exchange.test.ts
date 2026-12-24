import type { Base } from '@agent-tables/engine'
import { afterEach, expect, test } from 'vitest'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
type Loose = ReturnType<typeof JSON.parse>
type Reply = { readonly status: number; readonly body: Loose }

/** A person in a browser, and a program with a key of theirs. */
async function start() {
  const { app, close } = createTables({ database: ':memory:', origin, sendTo: [] })
  closing.push(close)
  let cookie = ''
  const page = async (method: string, path: string, body?: unknown): Promise<Reply> => {
    const response = await app.request(path, {
      method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    return { status: response.status, body: await response.json() }
  }
  await page('POST', '/api/sign-up', { name: 'ann', email: 'ann@example.com', password: 'long enough 1' })
  const keyFor = async (edits: boolean) => {
    const { key } = (await page('POST', '/api/keys', { name: 'Script', edits })).body
    return async (method: string, path: string, body?: unknown): Promise<Reply> => {
      const response = await app.request(`/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, body: await response.json() }
    }
  }
  const send = await keyFor(true),
    base: string = (await send('POST', '/bases', { title: 'Sales' })).body.base
  await send('POST', `/bases/${base}/import`, {
    name: 'People',
    csv: 'Name,Deal,Since\nAda,5,2026-01-02\nBob,7,2026-02-03\n',
  })
  const records = async (table: string) =>
    (await send('GET', `/bases/${base}/records?table=${table}`)).body.records.map((one: Loose) => one.values)
  return { page, send, look: await keyFor(false), base, records }
}

test('a program takes a base to Excel and back', async () => {
  const { send, look, base, records } = await start()
  const { excel } = (await look('GET', `/bases/${base}/excel`)).body
  const made = await send('POST', `/bases/${base}/import-excel`, { excel })
  expect(made.status).toBe(200)
  expect(await records(encodeURIComponent('People 2'))).toEqual(await records('People'))
  await send('POST', `/bases/${base}/edits`, {
    base,
    revision: made.body.revision,
    says: 'Hide a field',
    edits: [{ edit: 'changeView', table: 'People', view: 'All records', hidden: ['Deal'] }],
  })
  const seen = (await look('GET', `/bases/${base}/csv?table=People&view=${encodeURIComponent('All records')}`)).body.csv
  expect(seen).toContain('Name,Since\r\n')
  expect((await look('POST', `/bases/${base}/import-excel`, { excel })).status).toBe(403)
  expect((await send('POST', `/bases/${base}/import-excel`, { excel: 'bm90IGEgZmlsZQ==' })).status).toBe(400)
  expect((await send('GET', `/bases/${base}/excel?table=Nope`)).status).toBe(404)
})
test('a program looks at an import first, and then changes the records that match', async () => {
  const { send, look, base, records } = await start()
  const asked = {
    table: 'People',
    csv: 'Person;Deal;Mood\nada;6;good\nCy;much;bad\n',
    columns: { Person: 'Name' },
    match: 'Name',
  }
  const path = `/bases/${base}/import-records`,
    before = await records('People')
  const seen = await look('POST', path, { ...asked, preview: true })
  expect(seen.body).toMatchObject({ added: 1, changed: 1, leftOut: ['Mood'], problemCount: 1, problems: [{ line: 3 }] })
  expect(await records('People')).toEqual(before)
  expect((await look('POST', path, asked)).status).toBe(403)
  expect((await send('POST', path, asked)).body).toMatchObject({ added: 1, changed: 1, change: expect.any(String) })
  expect(await records('People')).toEqual([
    { Name: 'ada', Deal: 6, Since: '2026-01-02' },
    { Name: 'Bob', Deal: 7, Since: '2026-02-03' },
    { Name: 'Cy' },
  ])
  expect((await send('POST', path, { ...asked, columns: { Nobody: 'Name' } })).body.message).toContain('"Person"')
  expect((await send('POST', path, { table: 'People' })).body.message).toContain('either')
})
test('a base goes out as a file and comes in as a new one, for programs and for people', async () => {
  const { page, send, look, base } = await start()
  const { file } = (await look('GET', `/bases/${base}/file`)).body
  expect(JSON.stringify(file)).not.toContain('ann')
  const made = (await send('POST', '/bases/import', { file, title: 'Copy' })).body.base
  expect((await send('GET', `/bases/${made}`)).body).toMatchObject({
    title: 'Copy',
    yourRole: 'owner',
    tables: [{ name: 'People', records: 2 }],
  })
  const mine = await page('POST', '/api/bases/import', file)
  expect(mine.status).toBe(200)
  const opened = (await page('GET', `/api/bases/${mine.body.id}`)).body as { base: Base; title: string }
  expect(opened.title).toBe('Sales')
  expect(Object.values(opened.base.tables)[0]?.records).not.toEqual({})
  expect((await look('POST', '/bases/import', { file })).status).toBe(403)
  expect((await page('POST', '/api/bases/import', { ...file, version: 9 })).status).toBe(400)
  expect((await send('POST', '/bases/import', { file: { ...file, base: {} } })).body.message).toContain('not a base')
})
