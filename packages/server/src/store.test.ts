/** Databases that people have filled already must open with every later version. */
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, test } from 'vitest'
import { crew } from './crew.ts'
import { createTables } from './index.ts'
import { openStore, steps } from './store.ts'

const origin = 'http://localhost:4500'
/** What Agent Tables 0.8.0 wrote: a dump of a real database, never to be changed. */
const before = readFileSync(new URL('fixtures/before-0.9.sql', import.meta.url), 'utf8')
const cleaning: (() => void)[] = []
afterEach(() => {
  for (const clean of cleaning.splice(0)) clean()
})
function fileWith(sql: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  cleaning.push(() => rmSync(folder, { recursive: true }))
  const path = join(folder, 'tables.db'),
    db = new DatabaseSync(path)
  db.exec(sql)
  db.close()
  return path
}
function look<Found>(path: string, at: (db: DatabaseSync) => Found): Found {
  const db = new DatabaseSync(path)
  try {
    return at(db)
  } finally {
    db.close()
  }
}
const layout = (db: DatabaseSync) => db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY type, name').all()

/**
 * The first 16 letters of the SHA-256 of each released step. Add one for a new step. If an old one differs, undo your
 * change to that step: databases that ran it will not run it again.
 */
const released = [
  'ea52729893da4e8e',
  '648fa48d418ee789',
  'aa25ce68084585c1',
  '0447989b9c2b31ee',
  'aadbe8b629268be3',
  'a825abc002f8e59b',
  '369a7ed586ab67b4',
  'a6f18dda55633aaf',
  '4be9d58f26368d60',
  '4eec89d909bfde30',
  'f75c52edea93053a',
  '04b54037225c28c1',
]
test('no released step was changed', () => {
  expect(steps.map((step) => createHash('sha256').update(step).digest('hex').slice(0, 16))).toEqual(released)
})

test('a database of 0.8 keeps everything that was in it', async () => {
  const path = fileWith(before),
    team = crew(origin),
    [ann, ben] = [team.join('ann'), team.join('ben')],
    agent = team.agent(ann)
  const { app, close } = createTables({ people: team.people, database: path, origin })
  cleaning.push(() => void close())
  const send = async (path: string, body?: object) => {
    const response = await app.request(path, {
      headers: { Authorization: `Bearer ${agent}` },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    })
    expect(response.status, path).toBe(200)
    return response.json()
  }
  const { bases } = await send('/v1/bases')
  expect(bases).toMatchObject([
    { title: 'Shelf', role: 'owner' },
    { title: 'Stock', role: 'owner', revision: 4 },
  ])
  const [{ id: shelf }, { id: base }] = bases,
    at = `/v1/bases/${base}`
  expect(await send(at)).toMatchObject({ tables: [{ name: 'Teas' }], forms: [{ name: 'Ask', hasPassword: true }] })
  const { records } = await send(`${at}/records?table=Teas`)
  expect(records).toMatchObject([{ id: 'r_green', values: { Name: 'Green', Left: 3, Photo: [{ name: 'note.txt' }] } }])
  expect(await send(`${at}/files/${records[0].values.Photo[0].id}`)).toMatchObject({ text: 'leaves' })
  expect(await send(`${at}/comments?table=Teas&record=r_green`)).toMatchObject({
    threads: [{ comments: [{ text: 'Order more' }] }],
    people: [{ name: 'ann' }, { name: 'ben' }],
    watching: true,
  })
  expect((await send(`${at}/history`)).changes).toHaveLength(4)
  expect(await send(`${at}/links`)).toMatchObject({ links: [{ name: 'Teas: All records' }] })
  expect(await send(`/v1/bases/${shelf}/syncs`)).toMatchObject({
    syncs: [{ tableName: 'Teas', from: 'Stock: Teas, All records', problem: null }],
  })
  expect(await send('/v1/notifications/settings')).toMatchObject({ email: false })
  // The answer to an edit that got lost before the upgrade.
  expect(await send(`${at}/outcome?operationKey=first`)).toMatchObject({ revision: 1, status: 'committed' })
  const edits = [{ edit: 'setValues', table: 'Teas', records: [{ id: 'r_green', values: { Left: 2 } }] }]
  expect(await send(`${at}/edits`, { revision: 4, says: 'One less', edits })).toMatchObject({ revision: 5 })
  expect((await app.request(`/api/bases/${base}`, { headers: { Cookie: ben.cookie } })).status).toBe(200)
  expect((await app.request(`/api/bases/${shelf}`, { headers: { Cookie: ben.cookie } })).status).toBe(404)
})

test('old and new databases end with the same tables', () => {
  const [old, fresh] = [fileWith(before), fileWith('')]
  for (const path of [old, fresh, old]) openStore(path).close()
  expect(look(old, layout)).toEqual(look(fresh, layout))
  expect(look(old, (db) => db.prepare('SELECT count(*) AS n FROM changes').get())).toEqual({ n: 5 })
})
test('a database from a newer version, or from before Agent Access, is refused and stays as it is', () => {
  for (const [version, says] of [
    [99, /newer version/],
    [3, /earlier version/],
  ] as const) {
    const path = fileWith(`CREATE TABLE theirs (id); PRAGMA user_version = ${version}`)
    expect(() => openStore(path)).toThrow(says)
    expect(look(path, layout)).toHaveLength(1)
  }
})

/** Whoever else needs to write in one of these asks its owner, so that its rules are in one file. */
const owners: Readonly<Record<string, readonly string[]>> = {
  bases: ['bases.ts', 'crowd.ts'],
  shares: ['bases.ts'],
  changes: ['bases.ts'],
  edit_receipts: ['bases.ts'],
  crowd: ['bases.ts', 'crowd.ts'],
  gone: ['trail.ts'],
  touches: ['trail.ts'],
  trails: ['trail.ts'],
  contents: ['files.ts'],
  files: ['files.ts'],
  form_files: ['forms.ts'],
  form_passwords: ['forms.ts'],
  runs: ['runs.ts'],
  script_runs: ['automation.ts'],
  schedules: ['schedules.ts'],
  webhooks: ['webhooks.ts'],
  sends: ['sends.ts'],
  mail_days: ['sends.ts'],
  secret_headers: ['sends.ts'],
  connections: ['connections.ts'],
  change_hooks: ['change-hooks.ts'],
  reports: ['change-hooks.ts'],
  notifications: ['inbox.ts'],
  notification_settings: ['inbox.ts'],
  watches: ['watches.ts'],
  ai_asks: ['ai.ts'],
  ai_days: ['ai.ts'],
  view_links: ['view-links.ts'],
  syncs: ['syncs.ts'],
}
test('each table is written in one place', () => {
  const found: Record<string, string[]> = {}
  for (const file of readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts') || file === 'store.ts') continue
    const text = readFileSync(join(import.meta.dirname, file), 'utf8')
    for (const [, table = ''] of text.matchAll(/\b(?:INSERT(?: OR \w+)? INTO|UPDATE|DELETE FROM)\s+([a-z_]+)/g))
      found[table] = [...new Set([...(found[table] ?? []), file])].toSorted()
  }
  expect(found).toEqual(owners)
})
