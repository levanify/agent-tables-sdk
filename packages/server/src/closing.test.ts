/** `close()` while something is going on, for programs that have the server in their own. */
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { crew } from './crew.ts'
import { openStore, type Settings } from './index.ts'
import { closing, newStore, tablesFor, testDatabase } from './test-server.ts'

const origin = 'http://localhost:4500'
/** `open` gives the database for each start. */
function setUp(open: () => Promise<Settings['database']>, sendTo: readonly string[] = []) {
  const team = crew(origin),
    ann = team.join('ann')
  const start = async () => {
    const { app, close } = tablesFor({ database: await open(), origin, people: team.people, sendTo })
    const ask = async (method: string, path: string, body?: object) => {
      const response = await app.request(`/api/bases${path}`, {
        method,
        headers: { Cookie: ann.cookie, Origin: origin, 'Content-Type': 'application/json' },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
      return { status: response.status, said: await response.json() }
    }
    return { ask, close }
  }
  return { start }
}
const addTable = (at: number) => ({
  ...{ changeId: `change-${at}000`, baseRevision: 0, session: 'session-1', says: 'Add a table' },
  edits: [
    { edit: 'addTable', id: `t_${at}`, name: `Table ${at}`, fields: [{ id: 'f_1', name: 'Name', kind: 'text' }] },
  ],
})

test('three changes that are on their way are answered and kept', async () => {
  const { url, remove } = await testDatabase(),
    folder = mkdtempSync(join(tmpdir(), 'agent-tables-closing-'))
  closing.push(remove, () => rmSync(folder, { recursive: true }))
  // Closed with the server each time, so that a change cannot come later.
  const { start } = setUp(() => openStore({ url: url === 'memory:' ? join(folder, 'tables') : url })),
    first = await start(),
    { id } = (await first.ask('POST', '', { title: 'Studio' })).said
  const changes = [1, 2, 3].map((at) => first.ask('POST', `/${id}/changes`, addTable(at)))
  await first.close()
  expect((await Promise.all(changes)).map(({ status }) => status)).toEqual([200, 200, 200])
  const { ask, close } = await start(),
    { base, revision } = (await ask('GET', `/${id}`)).said
  // Whichever came first.
  expect([Object.keys(base.tables).sort(), revision]).toEqual([['t_1', 't_2', 't_3'], 3])
  await close()
})
test('a server far away that never answers holds it up for ten seconds, and no longer', async () => {
  let calls = 0
  const far = createServer(() => void calls++).listen(0, '127.0.0.1')
  await once(far, 'listening')
  closing.push(() => {
    far.closeAllConnections()
    far.close()
  })
  const at = far.address(),
    host = `127.0.0.1:${typeof at === 'object' ? at?.port : ''}`,
    database = await newStore(),
    { start } = setUp(async () => database, [host]),
    { ask, close } = await start(),
    { id } = (await ask('POST', '', { title: 'Studio' })).said
  const answer = ask('POST', `/${id}/syncs`, { name: 'Stock', csv: { url: `http://${host}/stock.csv`, minutes: 60 } })
  answer.catch(() => undefined)
  await expect.poll(() => calls).toBe(1)
  const began = performance.now()
  await close()
  expect(performance.now() - began).toBeLessThan(15_000)
  const next = await start()
  expect((await next.ask('GET', `/${id}`)).said.revision).toBe(0)
  await next.close()
}, 30_000)

/** As a program does it that has the package. */
const program = `
const [index, crewAt, url, origin] = process.argv.slice(1)
const { createTables, openStore } = await import(index),
  { crew } = await import(crewAt),
  team = crew(origin),
  ann = team.join('ann'),
  { app } = createTables({ database: await openStore({ url }), origin, people: team.people })
const made = await app.request('/api/bases', {
  method: 'POST',
  headers: { Cookie: ann.cookie, Origin: origin, 'Content-Type': 'application/json' },
  body: JSON.stringify({ title: 'Studio' }),
})
console.log(made.status)
`
test('a program that never closes ends by itself when it has nothing left to do', async () => {
  const { url, remove } = await testDatabase()
  closing.push(remove)
  const at = (file: string) => new URL(file, import.meta.url).href
  // The pool lets go of a connection after ten seconds that nobody uses it. It rejects if the time is up.
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--input-type=module', '--eval', program, at('./index.ts'), at('./crew.ts'), url, origin],
    { timeout: 40_000 },
  )
  expect(stdout.trim()).toBe('200')
}, 60_000)
