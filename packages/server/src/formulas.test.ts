import { afterEach, expect, test } from 'vitest'
import { createTables } from './index.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

test('an agent reads the functions and uses one', async () => {
  const origin = 'http://localhost:4500',
    { app, close } = createTables({ database: ':memory:', origin, sendTo: [] })
  closing.push(close)
  let cookie = ''
  const post = async (path: string, body: object) => {
    const response = await app.request(path, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    return response.json()
  }
  await post('/api/sign-up', { name: 'ann', email: 'ann@example.com', password: 'long enough 1' })
  const { key } = await post('/api/keys', { name: 'Script', edits: true })
  const send = async (method: string, path: string, body?: object) => {
    const response = await app.request(`/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return response.json()
  }
  const { functions, patterns } = await send('GET', '/functions')
  expect(patterns).toContain('stays blank')
  const extract = functions.find((one: { name: string }) => one.name === 'REGEX_EXTRACT')
  expect(extract).toMatchObject({ kind: 'Text', written: 'REGEX_EXTRACT(text, pattern)', gives: '1234' })

  const { base } = await send('POST', '/bases', { title: 'Orders' })
  const done = await send('POST', `/bases/${base}/edits`, {
    revision: 0,
    says: 'Add orders',
    edits: [
      { edit: 'addTable', name: 'Orders' },
      { edit: 'addField', table: 'Orders', field: { name: 'Number', kind: 'formula', formula: extract.example } },
      { edit: 'addRecords', table: 'Orders', records: [{ values: { Name: 'First' } }] },
    ],
  })
  expect(done).toMatchObject({ revision: 1 })
  expect((await send('GET', `/bases/${base}/records?table=Orders`)).records).toMatchObject([
    { values: { Name: 'First', Number: '1234' } },
  ])
})
