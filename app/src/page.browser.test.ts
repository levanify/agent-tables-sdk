import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { keyIn, run } from './running.ts'

let folder = ''
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'agent-tables-page-'))
  execFileSync('pnpm', ['build'], { cwd: resolve(import.meta.dirname, '..') })
}, 120_000)
afterAll(() => rmSync(folder, { recursive: true }))

test('the page that pnpm build makes lets its owner in, and shows what an agent does', async () => {
  const { origin, output, stop } = await run('start', { DATABASE: join(folder, 'tables.db') })
  const { CHROMIUM } = process.env,
    browser = await chromium.launch(CHROMIUM ? { executablePath: CHROMIUM } : { channel: 'chrome' })
  try {
    const page = await browser.newPage(),
      errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(origin)
    await page
      .getByRole('link', { name: /sign in/i })
      .or(page.getByLabel('Owner key'))
      .first()
      .waitFor()
    if ((await page.getByLabel('Owner key').count()) === 0) await page.getByRole('link', { name: /sign in/i }).click()
    await page.getByLabel('Owner key').fill(keyIn(output()))
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(`${origin}/**`)

    const { key } = await (await page.request.get(`${origin}/api/connecting`)).json(),
      send = async (path: string, body: object) => {
        const response = await fetch(`${origin}/v1${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}` },
          body: JSON.stringify(body),
        })
        return response.json()
      }
    const { base } = await send('/bases', { title: 'Tea shop' })
    const { revision } = await send(`/bases/${base}/import`, { name: 'Teas', csv: 'Name,Left\nSencha,3\n' })
    await page.goto(`${origin}/#${base}`)
    await page.getByText('Sencha').first().waitFor()
    // The page is open, and hears of it at once.
    const edits = [{ edit: 'addRecords', table: 'Teas', records: [{ values: { Name: 'Matcha' } }] }]
    expect(await send(`/bases/${base}/edits`, { revision, says: 'Add a tea', edits })).toMatchObject({
      revision: revision + 1,
    })
    await page.getByText('Matcha').first().waitFor()
    expect(errors).toEqual([])
  } finally {
    await browser.close()
    await stop()
  }
})
