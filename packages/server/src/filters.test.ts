import { afterEach, expect, test } from 'vitest'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

test('a program asks with groups of rules, and an open form holds outsiders to them', async () => {
  const { app, close } = createTables({ database: ':memory:', origin, sendTo: [] })
  closing.push(close)
  let cookie = ''
  const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await app.request(path, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    return { status: response.status, body: await response.json() }
  }
  await send('POST', '/api/sign-up', { name: 'Ann', email: 'ann@example.com', password: 'long enough 1' })
  const { key } = (await send('POST', '/api/keys', { name: 'Script', edits: true })).body
  const call = (method: string, path: string, body?: unknown) =>
    send(method, `/v1${path}`, body, { Authorization: `Bearer ${key}` })
  const { base } = (await call('POST', '/bases', { title: 'Tasks' })).body
  const when = { groups: [{ match: 'any', rules: [{ field: 'Hours', test: 'between', value: 5, to: 9 }] }] }
  const made = await call('POST', `/bases/${base}/edits`, {
    revision: 0,
    says: 'Start',
    edits: [
      {
        edit: 'addTable',
        name: 'Tasks',
        fields: [
          { name: 'Name', kind: 'text' },
          { name: 'Hours', kind: 'number' },
          { name: 'Why', kind: 'text' },
        ],
      },
      {
        edit: 'addRecords',
        table: 'Tasks',
        records: [{ values: { Name: 'Call', Hours: 1 } }, { values: { Name: 'Write', Hours: 6 } }],
      },
      {
        edit: 'addForm',
        id: 'm_ask',
        table: 'Tasks',
        name: 'Ask',
        open: true,
        questions: [{ field: 'Hours' }, { field: 'Why', required: true, when }],
      },
    ],
  })
  expect(made.body).toMatchObject({ revision: 1 })
  const filter = {
    rules: [{ field: 'Name', test: 'startsWith', value: 'w' }],
    groups: [
      {
        match: 'any',
        rules: [
          { field: 'Hours', test: 'between', value: 5, to: 9 },
          { field: 'Hours', test: 'is', value: 1 },
        ],
      },
    ],
  }
  const asked = encodeURIComponent(JSON.stringify(filter))
  expect((await call('GET', `/bases/${base}/records?table=Tasks&filter=${asked}`)).body).toMatchObject({
    count: 1,
    records: [{ values: { Name: 'Write' } }],
  })
  expect((await call('GET', `/bases/${base}/summary?table=Tasks&filter=${asked}`)).body).toMatchObject({ records: 1 })

  const form = `/api/forms/${base}/m_ask`,
    fields: Record<string, { id: string; name: string }> = (await send('GET', form)).body.table.fields
  const hours = Object.values(fields).find(({ name }) => name === 'Hours')?.id ?? ''
  const refused = await send('POST', form, { answers: { [hours]: 7 } })
  expect(refused.status).toBe(400)
  expect(refused.body.message).toContain('Why')
  expect((await send('POST', form, { answers: { [hours]: 2 } })).status).toBe(200)
})
