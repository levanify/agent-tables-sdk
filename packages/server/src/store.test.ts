/** Databases that people have filled already must open with every later version. */
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { testDatabase } from '@agent-kit/database/testing'
import { expect, test } from 'vitest'
import { crew } from './crew.ts'
import { oldSteps } from './data/old-tables.ts'
import { mostInPart, steps } from './data/tables.ts'
import { openStore } from './store.ts'
import { closing, emptyStore, serve } from './test-server.ts'

const origin = 'http://localhost:4500'
/** What Agent Tables 0.8.0 wrote: a dump of a real database, never to be changed. */
const before = readFileSync(new URL('fixtures/before-0.9.sql', import.meta.url), 'utf8')
function fileWith(sql: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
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
const released = ['9bcdf751966add45']
const releasedForSqlite = [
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
  const hashes = (all: readonly string[]) =>
    all.map((step) => createHash('sha256').update(step).digest('hex').slice(0, 16))
  expect(hashes(steps)).toEqual(released)
  expect(hashes(oldSteps)).toEqual(releasedForSqlite)
})

/** Opens the data of a file, as each of the ways to run this does. */
const ways = {
  'its own folder': (path: string) => openStore({ url: path }),
  'an empty database': async (path: string) => {
    // On a server if there is one for tests.
    const { url, remove } = await testDatabase()
    if (url === 'memory:') return ways['its own folder'](path)
    const database = await openStore({ url, sqliteFile: path })
    closing.push(remove)
    return database
  },
}
test.each(Object.entries(ways))('a database of 0.8 keeps everything that was in it, in %s', async (_, open) => {
  const path = fileWith(before),
    team = crew(origin),
    [ann, ben] = [team.join('ann'), team.join('ben')],
    agent = team.agent(ann)
  const { app } = await serve({ people: team.people, database: await open(path), origin })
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
  // The file stays as it was.
  expect(look(path, layout)).toContainEqual(expect.objectContaining({ name: 'contents' }))
})

test('a large base moves in parts, and is there again after a restart', async () => {
  const path = fileWith(before),
    long = 'long '.repeat(mostInPart / 2)
  const { id, base } = look(path, (db) => {
    const row = db.prepare('SELECT id, snapshot FROM bases WHERE snapshot_at = 0 LIMIT 1').get(),
      snapshot = JSON.parse(new TextDecoder().decode(row?.snapshot as Uint8Array))
    db.prepare('UPDATE bases SET snapshot = ? WHERE id = ?').run(
      new TextEncoder().encode(JSON.stringify({ ...snapshot, long })),
      String(row?.id),
    )
    return { id: String(row?.id), base: { ...snapshot, long } }
  })
  for (const _ of ['first', 'again']) {
    const db = await openStore({ url: path }),
      parts = await db.all('SELECT bytes FROM snapshots WHERE base = $1 ORDER BY part', [id])
    await db.close()
    expect(parts).toHaveLength(3)
    expect(JSON.parse(Buffer.concat(parts.map(({ bytes }) => bytes as Uint8Array)).toString())).toEqual(base)
  }
})
test('a database from a newer version, or from before Agent Access, is refused and stays as it is', async () => {
  for (const [version, says] of [
    [99, /newer version/],
    [3, /earlier version/],
  ] as const) {
    const path = fileWith(`CREATE TABLE theirs (id); PRAGMA user_version = ${version}`)
    await expect(openStore({ url: path })).rejects.toThrow(says)
    expect(look(path, layout)).toHaveLength(1)
  }
})
/** Contents have the same key for whoever has the same file. What a person wants to be told is about all their bases. */
const outside = ['bases', 'files', 'files_unused', 'notification_settings', 'schema_version']
test('everything belongs to a base, and so to its organization, and goes with it', async () => {
  const { database, end } = await emptyStore()
  closing.push(end)
  const rows = await database.all(
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema()
     AND table_name NOT IN (SELECT conrelid::regclass::text FROM pg_constraint WHERE contype = 'f' AND confdeltype = 'c')`,
  )
  expect(rows.map(({ name }) => name).toSorted()).toEqual(outside)
})

/** Only their types are still used, by what has not moved. */
const gone = ['bases.ts', 'crowd.ts', 'files.ts', 'open-bases.ts', 'trail.ts', 'data/old-tables.ts']
/** Whoever else needs to write in one of these asks its owner, so that its rules are in one file. */
const owners: Readonly<Record<string, readonly string[]>> = {
  bases: ['services/catalog.ts', 'services/changes.ts', 'services/crowd.ts'],
  snapshots: ['services/open-bases.ts'],
  shares: ['services/catalog.ts'],
  changes: ['services/changes.ts'],
  edit_receipts: ['services/changes.ts'],
  crowd: ['services/catalog.ts', 'services/crowd.ts'],
  gone: ['services/trail.ts'],
  touches: ['services/trail.ts'],
  trails: ['services/trail.ts'],
  base_files: ['services/files.ts'],
  form_files: ['services/forms.ts'],
  form_passwords: ['services/forms.ts'],
  runs: ['services/runs.ts'],
  script_runs: ['services/runner.ts'],
  schedules: ['services/schedules.ts'],
  webhooks: ['services/webhooks.ts'],
  sends: ['services/sends.ts'],
  mail_days: ['services/sends.ts'],
  secret_headers: ['services/sends.ts'],
  connections: ['services/connections.ts'],
  change_hooks: ['services/change-hooks.ts'],
  reports: ['services/change-hooks.ts'],
  notifications: ['services/inbox.ts'],
  notification_settings: ['services/inbox.ts'],
  watches: ['services/watches.ts'],
  ai_asks: ['services/ai-asks.ts'],
  ai_days: ['services/ai-asks.ts'],
  view_links: ['services/view-links.ts'],
  syncs: ['services/syncs.ts'],
}
test('each table is written in one place', () => {
  const found: Record<string, string[]> = {}
  for (const file of readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts') || gone.includes(file)) continue
    const text = readFileSync(join(import.meta.dirname, file), 'utf8')
    for (const [, table = ''] of text.matchAll(/\b(?:INSERT(?: OR \w+)? INTO|UPDATE|DELETE FROM)\s+([a-z_]+)/g))
      found[table] = [...new Set([...(found[table] ?? []), file])].toSorted()
  }
  expect(found).toEqual(owners)
})
