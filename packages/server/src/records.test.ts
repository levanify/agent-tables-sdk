import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test } from 'vitest'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
type App = ReturnType<typeof createTables>['app']
type Reply = { readonly status: number; readonly body: ReturnType<typeof JSON.parse> }
let turn = 0

function start(database = ':memory:'): App {
  const { app, close } = createTables({ database, origin })
  closing.push(close)
  return app
}
class Person {
  readonly #app: App
  readonly #session = `session-${++turn}`
  cookie = ''
  key = ''
  constructor(app: App) {
    this.#app = app
  }
  async send(method: string, path: string, body?: unknown): Promise<Reply> {
    const response = await this.#app.request(path, {
      method,
      headers: {
        Origin: origin,
        ...(path.startsWith('/v1') ? { Authorization: `Bearer ${this.key}` } : { Cookie: this.cookie }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    this.cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? this.cookie
    return { status: response.status, body: await response.json() }
  }
  async signUp(name: string, invite?: string): Promise<this> {
    const asked = { name, email: `${name}@example.com`, password: 'long enough 1', invite }
    expect((await this.send('POST', '/api/sign-up', asked)).status).toBe(200)
    this.key = (await this.send('POST', '/api/keys', { name: 'Claude', edits: true })).body.key
    return this
  }
  async edit(base: string, baseRevision: number, ...edits: readonly RawEdit[]): Promise<Reply> {
    const sent = { changeId: `change-${++turn}`, baseRevision, session: this.#session, says: 'Test', edits }
    return this.send('POST', `/api/bases/${base}/changes`, sent)
  }
  bringBack(base: string, items: readonly string[]): Promise<Reply> {
    const sent = { changeId: `bring-back-${++turn}`, session: this.#session, items }
    return this.send('POST', `/api/bases/${base}/trash`, sent)
  }
}
const people: RawEdit = {
  edit: 'addTable',
  id: 't_people',
  name: 'People',
  fields: [
    { id: 'f_name', name: 'Name', kind: 'text' },
    { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Customer'] },
    { id: 'f_boss', name: 'Boss', kind: 'link', table: 't_people' },
  ],
}
const add = (id: string, values: object): RawEdit => ({
  edit: 'addRecords',
  table: 'People',
  records: [{ id, values }],
})
const set = (id: string, values: object): RawEdit => ({ edit: 'setValues', table: 'People', records: [{ id, values }] })
const remove = (...records: readonly string[]): RawEdit => ({ edit: 'deleteRecords', table: 'People', records })

/** Ann owns a base with Ada and Bob in it, and has given Ben a role. */
async function shared(role = 'editor', app = start()) {
  const ann = await new Person(app).signUp('ann')
  const base: string = (await ann.send('POST', '/api/bases', { title: 'Sales' })).body.id
  const made = await ann.edit(
    base,
    0,
    people,
    add('r_ada', { Name: 'Ada', Stage: 'Lead' }),
    add('r_bob', { Name: 'Bob' }),
  )
  expect(made.status).toBe(200)
  const { invite } = (await ann.send('POST', `/api/bases/${base}/members`, { email: 'ben@example.com', role })).body
  const ben = await new Person(app).signUp('ben', new URL(invite).searchParams.get('invite') ?? '')
  const records = async () => (await ann.send('GET', `/api/bases/${base}`)).body.base.tables.t_people?.records
  const history = (record: string, query = '') =>
    ann.send('GET', `/api/bases/${base}/tables/People/records/${record}/history${query}`)
  return { app, ann, ben, base, records, history }
}

test('a record shows who changed what, at both ends of a link', async () => {
  const { ann, ben, base, history } = await shared()
  await ben.edit(base, 1, set('r_ada', { Stage: 'Customer', Boss: ['r_bob'] }))
  await ann.edit(base, 2, set('r_bob', { Name: 'Bobby' }))
  expect((await history('r_ada')).body.changes).toMatchObject([
    {
      byName: 'ben',
      what: 'changed',
      revision: 2,
      fields: [
        { field: 'Stage', before: 'Lead', after: 'Customer' },
        { field: 'Boss', before: '', after: 'Bobby' },
      ],
    },
    { byName: 'ann', what: 'added', fields: [{ field: 'Name', before: '', after: 'Ada' }, { field: 'Stage' }] },
  ])
  expect(
    (await history('r_bob')).body.changes.map(({ fields }: { fields: { field: string }[] }) => fields[0]?.field),
  ).toEqual(['Name', 'Boss (back)', 'Name'])
  expect((await history('r_nobody')).status).toBe(404)
  const agent = await ben.send('GET', `/v1/bases/${base}/record-history?table=People&record=r_ada&limit=1`)
  expect(agent.body).toMatchObject({ changes: [{ revision: 2 }], next: 2 })
  const older = await ben.send('GET', `/v1/bases/${base}/record-history?table=People&record=r_ada&limit=1&before=2`)
  expect(older.body.changes).toMatchObject([{ revision: 1, what: 'added' }])
})
test('somebody without access sees no history and no trash, and brings nothing back', async () => {
  const { app, ann, ben, base } = await shared('commenter')
  await ann.edit(base, 1, remove('r_ada'))
  expect((await ben.send('GET', `/api/bases/${base}/trash`)).body.items).toHaveLength(1)
  expect((await ben.bringBack(base, ['tables/t_people/records/r_ada'])).status).toBe(403)
  const { invite } = (await ann.send('POST', '/api/bases', { title: 'Other' })).body
  expect(invite).toBeUndefined()
  const other = (await ben.send('POST', '/api/bases', { title: 'Mine' })).body.id
  for (const path of ['trash', 'tables/People/records/r_ada/history'])
    expect((await ann.send('GET', `/api/bases/${other}/${path}`)).status, path).toBe(404)
  expect((await ann.bringBack(other, ['tables/t_people'])).status).toBe(404)
  expect((await new Person(app).send('GET', `/api/bases/${base}/trash`)).status).toBe(401)
})
test('what is deleted waits in the trash with who and when, and comes back without setting off workflows', async () => {
  const { ann, ben, base, records } = await shared()
  await ann.edit(base, 1, set('r_ada', { Boss: ['r_bob'] }), {
    edit: 'addWorkflow',
    table: 'People',
    name: 'New one',
    steps: [{ kind: 'set', values: { Stage: 'Lead' } }],
  })
  const before = await records()
  await ben.edit(base, 2, remove('r_ada'))
  await ann.edit(base, 3, remove('r_bob'), { edit: 'deleteField', table: 'People', field: 'Stage' })
  const { items, count } = (await ann.send('GET', `/api/bases/${base}/trash`)).body
  expect(count).toBe(3)
  expect(items).toMatchObject([
    { kind: 'field', name: 'Stage', table: 'People', byName: 'ann' },
    { kind: 'record', name: 'Bob', table: 'People', byName: 'ann' },
    { item: 'tables/t_people/records/r_ada', kind: 'record', name: 'Ada', byName: 'ben', at: expect.any(String) },
  ])
  const alone = await ben.bringBack(base, ['tables/t_people/records/r_ada'])
  expect(alone.body.missing).toEqual(['1 record that Ada linked to in Boss'])
  expect((await ben.send('GET', `/api/bases/${base}/history`)).body.changes[0].says).toBe('Bring back from the trash')
  expect(
    (
      await ann.bringBack(
        base,
        items.slice(0, 2).map(({ item }: { item: string }) => item),
      )
    ).body.missing,
  ).toEqual([])
  expect(await records()).toEqual(before)
  expect((await ann.send('GET', `/api/bases/${base}/trash`)).body).toEqual({ items: [], count: 0 })
  expect((await ann.bringBack(base, ['tables/t_people/records/r_ada'])).status).toBe(400)
  expect((await ann.bringBack(base, ['tables/t_people/records/r_none'])).status).toBe(404)
  expect((await ann.send('GET', `/api/bases/${base}/runs`)).body.runs).toEqual([])
})
test('an agent reads the trash and brings a table back, and a person can undo that', async () => {
  const { ann, base, records } = await shared()
  await ann.edit(base, 1, { edit: 'deleteTable', table: 'People' })
  const [{ item }] = (await ann.send('GET', `/v1/bases/${base}/trash`)).body.items
  const back = await ann.send('POST', `/v1/bases/${base}/trash`, { items: [item], changeId: 'bring-it-back' })
  expect(back.body).toMatchObject({ revision: 3, missing: [] })
  expect(Object.keys(await records())).toEqual(['r_ada', 'r_bob'])
  // Sent again after a lost answer, it still happened once.
  const again = await ann.send('POST', `/v1/bases/${base}/trash`, { items: [item], changeId: 'bring-it-back' })
  expect(again.body.change).toBe(back.body.change)
  const undone = await ann.send('POST', `/api/bases/${base}/undo`, {
    changeId: 'undo-bring-back',
    session: 'session-of-ann',
    undoes: back.body.change,
  })
  expect(undone.status).toBe(200)
  expect((await ann.send('GET', `/api/bases/${base}/trash`)).body.items).toMatchObject([{ kind: 'table' }])
})
test('the trash forgets after 30 days', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
  const file = join(folder, 'test.db')
  const { ann, base } = await shared('editor', start(file))
  await ann.edit(base, 1, remove('r_ada'))
  const old = new Date(Date.now() - 31 * 86_400_000).toISOString()
  const db = new DatabaseSync(file)
  db.prepare("UPDATE changes SET content = json_set(content, '$.at', ?) WHERE base = ? AND revision = 2").run(old, base)
  db.close()
  expect((await ann.send('GET', `/api/bases/${base}/trash`)).body.count).toBe(0)
  expect((await ann.bringBack(base, ['tables/t_people/records/r_ada'])).status).toBe(404)
})
test('a database of the first version opens, and knows what was deleted before', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
  const file = join(folder, 'test.db'),
    first = createTables({ database: file, origin })
  const { ann, base } = await shared('editor', first.app)
  await ann.edit(base, 1, remove('r_ada'))
  first.close()
  const db = new DatabaseSync(file)
  // Everything the first version did not have.
  for (const table of ['touches', 'gone', 'trails', 'left_people', 'files', 'contents']) db.exec(`DROP TABLE ${table}`)
  for (const table of ['sends', 'schedules', 'webhooks', 'secret_headers']) db.exec(`DROP TABLE ${table}`)
  for (const table of ['connections', 'mail_days', 'script_runs', 'reports', 'change_hooks'])
    db.exec(`DROP TABLE ${table}`)
  db.exec('DROP INDEX runs_id')
  for (const column of ['id', 'took', 'steps']) db.exec(`ALTER TABLE runs DROP COLUMN ${column}`)
  db.exec('PRAGMA user_version = 1')
  db.close()
  const again = new Person(start(file))
  again.cookie = ann.cookie
  expect((await again.send('GET', `/api/bases/${base}/trash`)).body.items).toMatchObject([{ name: 'Ada' }])
  const { changes } = (await again.send('GET', `/api/bases/${base}/tables/People/records/r_ada/history`)).body
  expect(changes.map(({ what }: { what: string }) => what)).toEqual(['deleted', 'added'])
})
test('people mention members only, and change only their own comments', async () => {
  const { ann, ben, base } = await shared('commenter')
  const comment = (text: string, parts = {}): RawEdit => ({
    edit: 'addComment',
    table: 'People',
    record: 'r_ada',
    text,
    ...parts,
  })
  const { people: here } = (await ben.send('GET', `/v1/bases/${base}/comments?table=People&record=r_ada`)).body
  expect(here).toEqual([
    { id: expect.any(String), name: 'ann' },
    { id: expect.any(String), name: 'ben' },
  ])
  expect((await ben.edit(base, 1, comment('Hi <@u_nobody>'))).body.message).toBe(
    'There is no u_nobody in this base to mention',
  )
  expect((await ben.edit(base, 1, comment(`Hi <@${here[0].id}>`))).status).toBe(200)
  const read = async () => (await ann.send('GET', `/v1/bases/${base}/comments?table=People&record=r_ada`)).body.threads
  const [{ comments }] = await read(),
    { id } = comments[0]
  expect((await ann.edit(base, 2, { edit: 'changeComment', comment: id, text: 'Mine now' })).status).toBe(403)
  expect((await ben.edit(base, 2, { edit: 'changeComment', comment: id, text: 'Hello' })).status).toBe(200)
  await ann.edit(base, 3, comment('Hello back', { replyTo: id }))
  await ann.edit(base, 4, { edit: 'reactToComment', comment: id, with: 'party' })
  expect(await read()).toMatchObject([
    {
      done: false,
      comments: [
        { text: 'Hello', edited: expect.any(String), reactions: [{ with: 'party', byName: 'ann' }] },
        { text: 'Hello back', byName: 'ann' },
      ],
    },
  ])
})
test('an agent finds duplicates, merges them, and replaces text after a look', async () => {
  const { ann, base, records } = await shared()
  await ann.edit(base, 1, add('r_ada2', { Name: ' ada', Stage: 'Customer' }))
  const found = await ann.send('GET', `/v1/bases/${base}/duplicates?table=People&fields=["Name"]&loose=true`)
  expect(found.body).toMatchObject({ groups: [['r_ada', 'r_ada2']], count: 1 })
  const merged = await ann.send('POST', `/v1/bases/${base}/edits`, {
    revision: found.body.revision,
    says: 'Merge',
    edits: [{ edit: 'mergeRecords', table: 'People', keep: 'r_ada', records: ['r_ada2'], take: { Stage: 'r_ada2' } }],
  })
  expect(merged.status).toBe(200)
  const asked = { table: 'People', find: 'b', replace: 'p', fields: ['Name'] }
  const look = await ann.send(
    'GET',
    `/v1/bases/${base}/replace?table=People&find=b&replace=p&fields=${encodeURIComponent('["Name"]')}`,
  )
  expect(look.body).toMatchObject({ changes: [{ record: 'r_bob', field: 'Name', before: 'Bob', after: 'pop' }] })
  expect((await records()).r_bob.values.f_name).toBe('Bob')
  const done = await ann.send('POST', `/v1/bases/${base}/replace`, { ...asked, revision: look.body.revision })
  expect(done.body).toMatchObject({ replaced: 1, left: 0 })
  expect((await records()).r_bob.values.f_name).toBe('pop')
  expect(
    (await ann.send('GET', `/v1/bases/${base}/replace?table=People&find=x&replace=1&fields=["Boss"]`)).status,
  ).toBe(400)
})
test('the history of one record stays quick among many changes and large ones', async () => {
  const { ann, base, history } = await shared()
  const many = Array.from({ length: 2_000 }, (_, at) => ({ id: `r_${at}`, values: { Name: `P${at}`, Stage: 'Lead' } }))
  await ann.edit(base, 1, { edit: 'addRecords', table: 'People', records: many })
  for (let at = 0; at < 200; at++) await ann.edit(base, at + 2, set(`r_${at}`, { Name: `Q${at}` }))
  await history('r_7')
  const started = performance.now(),
    { changes } = (await history('r_7')).body,
    took = performance.now() - started
  expect(changes.map(({ what }: { what: string }) => what)).toEqual(['changed', 'added'])
  console.log(`one record among 200 changes and 2,000 added: ${Math.round(took)} ms`)
  expect(took).toBeLessThan(1_000)
})
