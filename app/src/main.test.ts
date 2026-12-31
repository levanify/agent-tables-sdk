import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { closing, testDatabase } from '../../packages/server/src/test-server.ts'
import { keyIn, run, signIn } from './running.ts'

// A busy computer takes a while to start a program.
vi.setConfig({ testTimeout: 60_000 })
let folder = ''
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'agent-tables-app-'))
})
afterAll(() => rmSync(folder, { recursive: true }))

test('pnpm start needs no settings, tells its key once made, and has everything after a restart', async () => {
  const DATABASE = join(folder, 'new', 'tables.db')
  const first = await run('start', { DATABASE })
  expect(first.code, first.output()).toBeUndefined()
  const key = keyIn(first.output())
  expect(key).toHaveLength(24)
  expect(await (await fetch(`${first.origin}/healthz`)).text()).toBe('ok')
  await expect(signIn(first.origin, 'a wrong key')).rejects.toThrow('403')

  const cookie = await signIn(first.origin, key),
    page = { Cookie: cookie, Origin: first.origin }
  const agent = (await (await fetch(`${first.origin}/api/connecting`, { headers: page })).json()).key
  const made = await fetch(`${first.origin}/v1/bases`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${agent}` },
    body: JSON.stringify({ title: 'Tea shop' }),
  })
  expect(made.status).toBe(200)
  const { base } = await made.json()
  const short = await fetch(`${first.origin}/app/${base}/a page`, { redirect: 'manual' })
  expect([short.status, short.headers.get('Location')]).toEqual([302, `/#app/${base}/a%20page`])
  expect(await first.stop()).toBe(0)

  const again = await run('start', { DATABASE })
  expect(keyIn(again.output())).toBe(key)
  const { bases } = await (
    await fetch(`${again.origin}/v1/bases`, { headers: { Authorization: `Bearer ${agent}` } })
  ).json()
  expect(bases).toMatchObject([{ id: base, title: 'Tea shop', role: 'owner' }])
  expect(await again.stop()).toBe(0)
  // Whoever reads these files is the owner.
  for (const name of ['owner-key', 'tables.db.key'])
    expect((statSync(join(folder, 'new', name)).mode & 0o777).toString(8), name).toBe('600')
  expect(again.output()).not.toContain(readFileSync(`${DATABASE}.key`, 'utf8'))
})

test.each([
  ['MAX_FILE_MB', '201', 'MAX_FILE_MB has to be a number from 1 to 200'],
  ['DATABASE_POOL', '0', 'DATABASE_POOL has to be a whole number'],
  ['LINK_SECRET', 'short', 'LINK_SECRET needs at least 32 letters'],
  ['AI_PER_DAY', '0', 'AI_PER_DAY has to be a whole number'],
  ['AI_CREDITS', '-1', 'AI_CREDITS has to be a whole number'],
  ['PROXIES', 'two', 'PROXIES has to be a whole number'],
  ['MAIL_FROM', 'tables@example.com', 'Set both SMTP_URL and MAIL_FROM'],
  // Without a key of your own, the whole network could come in with one that only this computer shows.
  ['HOST', '0.0.0.0', 'OWNER_KEY'],
])('it does not start with %s=%s', async (setting, value, says) => {
  const failed = await run('start', { DATABASE: join(folder, 'no.db'), [setting]: value })
  expect(failed.code, failed.output()).toBe(1)
  expect(failed.output()).toContain(says)
})

test('on a server everything is in its database, and nothing in the folder', async () => {
  const { url, remove } = await testDatabase()
  closing.push(remove)
  const settings = {
    DATABASE: join(folder, 'beside', 'tables.db'),
    ...{ DATABASE_URL: url, DATABASE_POOL: '2', OWNER_KEY: 'a key of 24 letters here' },
    LINK_SECRET: 'a secret of more than 32 letters',
  }
  if (url !== 'memory:') {
    // What is not a database cannot be taken over, and nothing starts without it.
    const wrong = await run('start', { ...settings, SQLITE_FILE: join(folder, 'new', 'owner-key') })
    expect([wrong.code, wrong.output()]).toEqual([1, expect.stringContaining('owner-key')])
  }
  const app = await run('start', settings)
  expect(app.code, app.output()).toBeUndefined()
  await signIn(app.origin, settings.OWNER_KEY)
  expect(await app.stop()).toBe(0)
  expect(readdirSync(join(folder, 'beside'))).toEqual([])
})

test('pnpm dev serves the page from its sources, beside the same server', async () => {
  const dev = await run('dev', { DATABASE: join(folder, 'dev.db') })
  expect(dev.code, dev.output()).toBeUndefined()
  expect(await (await fetch(`${dev.origin}/healthz`)).text()).toBe('ok')
  expect(await (await fetch(dev.origin)).text()).toContain('/@vite/client')
  expect((await fetch(`${dev.origin}/v1/bases`)).status).toBe(401)
  expect(await dev.stop()).toBe(0)
})
