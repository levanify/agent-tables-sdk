import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'
import { keyIn, run } from './running.ts'

let folder = '',
  browser: Browser
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'agent-tables-page-'))
  execFileSync('pnpm', ['build'], { cwd: resolve(import.meta.dirname, '..') })
  const { CHROMIUM } = process.env
  browser = await chromium.launch(CHROMIUM ? { executablePath: CHROMIUM } : { channel: 'chrome' })
})
afterAll(async () => {
  await browser.close()
  rmSync(folder, { recursive: true })
})

/** The page with its owner signed in, and an agent beside it that changes things meanwhile. */
async function entered() {
  const { origin, output, stop } = await run('start', {
      DATABASE: join(mkdtempSync(join(folder, 'at-')), 'tables.db'),
    }),
    page = await browser.newPage({ viewport: { width: 1300, height: 800 } }),
    errors: string[] = []
  onTestFinished(async () => {
    await page.close()
    await stop()
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(origin)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByLabel('Owner key').fill(keyIn(output()))
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL(`${origin}/**`)
  const { key } = await (await page.request.get(`${origin}/api/connecting`)).json(),
    ask = async (method: string, path: string, body?: object) => {
      const response = await fetch(`${origin}/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return response.json()
    }
  return { page, errors, origin, ask, send: (path: string, body: object) => ask('POST', path, body) }
}
test('the page that pnpm build makes lets its owner in, and shows what an agent does', async () => {
  const { page, errors, origin, send } = await entered()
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
})

/** A table with 200 clients on the page, where the agent is somebody who writes at the same time. */
async function clients() {
  const { page, errors, origin, ask, send } = await entered(),
    { base } = await send('/bases', { title: 'Shop' })
  const many = Array.from({ length: 200 }, (_, at) => ({
    id: `r_${at}`,
    values: { Name: `Client ${at}`, City: 'Old', Note: 'Old' },
  }))
  const fields = [
    { id: 'f_name', name: 'Name', kind: 'text' },
    { id: 'f_city', name: 'City', kind: 'text' },
    { id: 'f_note', name: 'Note', kind: 'long' },
    ...Array.from({ length: 20 }, (_, at) => ({ id: `f_${at}`, name: `More ${at}`, kind: 'text' })),
  ]
  const edits = async (...list: object[]) => {
    const { revision } = await ask('GET', `/bases/${base}`)
    await send(`/bases/${base}/edits`, { revision, says: 'Change it', edits: list })
  }
  await edits(
    { edit: 'addTable', id: 't_c', name: 'Clients', fields },
    { edit: 'addRecords', table: 't_c', records: many },
  )
  const box = page.locator('.at-writing')
  return {
    ...{ page, errors, box },
    /** Opens the cell with the city of a client. */
    openCity: async (at: number) => {
      await page.goto(`${origin}/#${base}/t_c`)
      const row = page.getByRole('row').filter({ has: page.getByText(`Client ${at}`, { exact: true }) })
      await row.getByRole('gridcell').filter({ hasText: /^Old$/ }).first().dblclick()
      await box.waitFor()
    },
    openRecord: async (at: number) => {
      await page.goto(`${origin}/#${base}/t_c/r_${at}`)
      const note = page.getByRole('complementary').getByLabel('Note', { exact: true })
      await note.waitFor()
      return note
    },
    /** Somebody else writes, and the page has heard of it when Name says so. */
    bobWrites: async (at: number, values: object) => {
      const Name = `Client ${at} of Bob`
      await edits({ edit: 'setValues', table: 't_c', records: [{ id: `r_${at}`, values: { ...values, Name } }] })
      await page.getByText(Name, { exact: true }).first().waitFor()
    },
    /** What the server has. */
    kept: async (at: number) => (await ask('GET', `/bases/${base}/records/t_c/r_${at}`)).record.values,
  }
}
test('a cell that is only open does not write its old value over a new one', async () => {
  const { errors, box, openCity, bobWrites, kept } = await clients()
  await openCity(1)
  await bobWrites(1, { City: 'New by Bob' })
  await box.press('Enter')
  await box.waitFor({ state: 'detached' })
  // What is written afterwards is on the server after what came before it.
  await openCity(2)
  await box.fill('Sent last')
  await box.press('Enter')
  await expect.poll(() => kept(2)).toMatchObject({ City: 'Sent last' })
  expect(await kept(1)).toMatchObject({ City: 'New by Bob' })
  expect(errors).toEqual([])
})
test('when both wrote in a cell, the page asks whose text stays', async () => {
  const { page, box, openCity, bobWrites, kept } = await clients()
  await openCity(1)
  await box.fill('New by Ann')
  await bobWrites(1, { City: 'New by Bob' })
  await box.press('Enter')
  const question = page.getByRole('dialog', { name: 'City was changed while you were writing' })
  await question.getByText('New by Bob').waitFor()
  // Going back leaves what was typed in the box.
  await question.getByRole('button', { name: 'Cancel' }).click()
  // By its role it is gone as soon as it closes, and the page hears of that a moment later.
  await page.locator('dialog').waitFor({ state: 'detached' })
  expect(await box.inputValue()).toBe('New by Ann')
  await box.press('Enter')
  await question.getByRole('button', { name: 'Take theirs' }).click()
  await box.waitFor({ state: 'detached' })
  expect(await kept(1)).toMatchObject({ City: 'New by Bob' })

  await openCity(2)
  await box.fill('New by Ann')
  await bobWrites(2, { City: 'New by Bob' })
  await box.press('Enter')
  await question.getByRole('button', { name: 'Keep mine' }).click()
  await expect.poll(() => kept(2)).toMatchObject({ City: 'New by Ann' })
})
test('text typed in a cell is still there after scrolling far away and back', async () => {
  const { page, box, openCity, kept } = await clients(),
    grid = page.getByRole('grid')
  await openCity(3)
  await box.fill('New by Ann')
  const scroll = (to: { top?: number; left?: number }) => grid.evaluate((element, by) => element.scrollTo(by), to)
  await scroll({ top: 5000 })
  await page.getByText('Client 150', { exact: true }).waitFor()
  await scroll({ top: 0, left: 3000 })
  await page.getByRole('columnheader', { name: 'More 19' }).waitFor()
  await scroll({ left: 0 })
  expect(await box.inputValue({ timeout: 2_000 })).toBe('New by Ann')
  await box.press('Enter')
  await expect.poll(() => kept(3)).toMatchObject({ City: 'New by Ann' })
})
test('text typed in the record panel stays when somebody else saves the same field', async () => {
  const { page, openRecord, bobWrites, kept } = await clients(),
    question = page.getByRole('dialog', { name: 'Note was changed while you were writing' })
  const note = await openRecord(4)
  // Nobody types here yet, so the box follows.
  await bobWrites(4, { Note: 'First by Bob' })
  await expect.poll(() => note.inputValue()).toBe('First by Bob')
  await note.fill('Ten minutes of Ann')
  await bobWrites(4, { Note: 'Second by Bob', City: 'Too' })
  await page.getByRole('complementary').getByLabel('City').click()
  await question.getByText('Second by Bob').waitFor()
  await question.getByRole('button', { name: 'Keep mine' }).click()
  await expect.poll(() => kept(4)).toMatchObject({ Note: 'Ten minutes of Ann', City: 'Too' })
  expect(await note.inputValue()).toBe('Ten minutes of Ann')
})
test('Escape closes the record panel and keeps what was typed there', async () => {
  const { page, openRecord, kept } = await clients()
  const note = await openRecord(5)
  await note.fill('Ten minutes of Ann')
  await note.press('Escape')
  await page.getByRole('complementary').waitFor({ state: 'detached' })
  await expect.poll(() => kept(5)).toMatchObject({ Note: 'Ten minutes of Ann' })
})
test('Escape in the record panel asks whose text stays when both wrote, and once more goes on writing', async () => {
  const { page, openRecord, bobWrites, kept } = await clients(),
    question = page.getByRole('dialog', { name: 'Note was changed while you were writing' })
  const note = await openRecord(6)
  await note.fill('Ten minutes of Ann')
  await bobWrites(6, { Note: 'New by Bob' })
  await note.press('Escape')
  await question.getByText('New by Bob').waitFor({ timeout: 5_000 })
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  expect(await note.inputValue()).toBe('Ten minutes of Ann')
  await note.press('Escape')
  await question.getByRole('button', { name: 'Keep mine' }).click({ timeout: 5_000 })
  await expect.poll(() => kept(6)).toMatchObject({ Note: 'Ten minutes of Ann' })
})
test('going back in the browser keeps what was typed in the record panel', async () => {
  const { page, openRecord, bobWrites, kept } = await clients(),
    question = page.getByRole('dialog', { name: 'Note was changed while you were writing' })
  await openRecord(7)
  const note = await openRecord(8)
  await expect.poll(() => page.getByRole('complementary').getByLabel('Name').inputValue()).toBe('Client 8')
  await note.fill('Ten minutes of Ann')
  await page.goBack()
  await expect.poll(() => page.getByRole('complementary').getByLabel('Name').inputValue()).toBe('Client 7')
  await expect.poll(() => kept(8)).toMatchObject({ Note: 'Ten minutes of Ann' })
  // Nothing goes away before somebody has said whose text stays.
  await note.fill('An hour of Ann')
  await bobWrites(7, { Note: 'New by Bob' })
  await page.goForward()
  await question.getByRole('button', { name: 'Keep mine' }).click({ timeout: 5_000 })
  await expect.poll(() => page.getByRole('complementary').getByLabel('Name').inputValue()).toBe('Client 8')
  await expect.poll(() => kept(7)).toMatchObject({ Note: 'An hour of Ann' })
})
