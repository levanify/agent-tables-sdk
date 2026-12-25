import { afterEach, expect, test } from 'vitest'
import { crew } from './crew.ts'
import { createTables } from './index.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

test('an agent reads the functions and uses one', async () => {
  const origin = 'http://localhost:4500',
    team = crew(origin),
    { app, close } = createTables({ people: team.people, database: ':memory:', origin, sendTo: [] })
  closing.push(close)
  const key = team.agent(team.join('ann'))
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
