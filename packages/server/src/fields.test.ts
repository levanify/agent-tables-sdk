import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test } from 'vitest'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
const folder = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'tables-'))
  closing.push(() => rmSync(made, { recursive: true }))
  return made
}
interface Kept {
  readonly by: string
  readonly values: Readonly<Record<string, unknown>>
}
interface Body {
  readonly id: string
  readonly invite: string
  readonly message: string
  readonly people: readonly { readonly id: string; readonly name: string; readonly gone?: boolean }[]
  readonly base: {
    readonly people?: unknown
    readonly tables: { readonly t_jobs: { readonly records: Record<string, Kept> } }
  }
}
let turn = 0
function visitor(tables: ReturnType<typeof createTables>) {
  let cookie = ''
  const send = async (method: string, path: string, sent?: unknown) => {
    const response = await tables.app.request(path, {
      method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      ...(sent === undefined ? {} : { body: JSON.stringify(sent) }),
    })
    cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    return { status: response.status, body: (await response.json()) as Body }
  }
  return {
    send,
    signUp: (name: string, invite?: string) =>
      send('POST', '/api/sign-up', { name, email: `${name}@example.com`, password: 'long enough 1', invite }),
    edit: (base: string, baseRevision: number, ...edits: readonly RawEdit[]) =>
      send('POST', `/api/bases/${base}/changes`, {
        changeId: `fields-${++turn}`,
        baseRevision,
        session: 'fields-session',
        says: 'Test',
        edits,
      }),
  }
}
const jobs: RawEdit = {
  edit: 'addTable',
  id: 't_jobs',
  name: 'Jobs',
  fields: [
    { id: 'f_name', name: 'Name', kind: 'text', unique: true },
    { id: 'f_who', name: 'Who', kind: 'person', many: false },
  ],
}
const job = (id: string, values: object): RawEdit => ({ edit: 'addRecords', table: 'Jobs', records: [{ id, values }] })

test('people of a base come from the server, keep their name when they leave, and are never saved in it', async () => {
  const database = join(folder(), 'tables.db')
  const tables = createTables({ database, origin, sendTo: [] })
  const ann = visitor(tables),
    ben = visitor(tables)
  await ann.signUp('ann')
  const base = (await ann.send('POST', '/api/bases', { title: 'Work' })).body.id
  const { invite } = (
    await ann.send('POST', `/api/bases/${base}/members`, { email: 'ben@example.com', role: 'editor' })
  ).body
  await ben.signUp('ben', new URL(invite).searchParams.get('invite') ?? '')
  expect((await ben.edit(base, 0, jobs, job('r_one', { Name: 'One', Who: 'ben' }))).status).toBe(200)

  const { people } = (await ann.send('GET', `/api/bases/${base}/people`)).body
  const id = people.find(({ name }) => name === 'ben')?.id
  const read = (await ann.send('GET', `/api/bases/${base}`)).body.base
  expect(read.people).toBeUndefined()
  expect(read.tables.t_jobs.records['r_one']).toMatchObject({ by: id, values: { f_who: [id] } })
  expect((await ben.edit(base, 1, job('r_two', { Name: 'one' }))).body.message).toContain('no two may have the same')

  expect((await ann.send('DELETE', `/api/bases/${base}/members/${id}`)).status).toBe(200)
  expect((await ann.send('GET', `/api/bases/${base}/people`)).body.people).toContainEqual({
    id,
    name: 'ben',
    gone: true,
  })
  expect((await ben.send('GET', `/api/bases/${base}/people`)).status).toBe(404)
  expect((await ann.edit(base, 1, job('r_two', { Name: 'Two', Who: 'ben' }))).body.message).toContain(
    'Nobody called "ben"',
  )
  tables.close()

  // Opened again, the names are still there.
  const again = createTables({ database, origin, sendTo: [] })
  closing.push(again.close)
  const back = visitor(again)
  await back.send('POST', '/api/sign-in', { email: 'ann@example.com', password: 'long enough 1' })
  expect((await back.send('GET', `/api/bases/${base}/people`)).body.people).toHaveLength(2)
  const copy = (await back.send('POST', `/api/bases/${base}/duplicate`, { title: 'Copy' })).body.id
  expect((await back.send('GET', `/api/bases/${copy}/people`)).body.people).toContainEqual({
    id,
    name: 'ben',
    gone: true,
  })
})
