/** How the program ends when it is asked to, as a container does it: what goes on, what is cut off, and how long it takes. */
import { once } from 'node:events'
import { createServer } from 'node:net'
import { beforeAll, expect, test } from 'vitest'
import {
  closing,
  forAll,
  greeting,
  listenTo,
  newBase,
  Program,
  posts,
  receiver,
  second,
  sent,
  setDeal,
  sleep,
} from './support.ts'

let program: Program
let far: Awaited<ReturnType<typeof receiver>>
let mail: { readonly address: string; readonly calls: () => number }
/** A mail server that takes calls and never says a word. */
async function silent() {
  let calls = 0
  const server = createServer((socket) => {
    calls++
    socket.on('error', () => undefined)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  closing.push(() => server.close())
  const at = server.address()
  return { address: `smtp://127.0.0.1:${typeof at === 'object' ? at?.port : ''}`, calls: () => calls }
}
beforeAll(async () => {
  const [started, end] = await forAll(async () => {
    far = await receiver(() => 'waits')
    mail = await silent()
    return Program.start({ SEND_TO: far.host, SMTP_URL: mail.address, MAIL_FROM: 'tables@example.com' })
  })
  program = started
  return end
})
const page = (method: string, path: string, body?: unknown) => program.page(method, path, body)
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => 'answered',
    () => 'cut off',
  )

test.each(['SIGTERM', 'SIGINT'] as const)('%s ends it at once with code 0, also with open pages', async (signal) => {
  const base = await newBase(page),
    lines = await Promise.all(
      [1, 2, 3].map(async () =>
        listenTo(await program.fetch(`${base.path}/live`, { headers: { Cookie: program.cookie } })),
      ),
    )
  await base.edit(setDeal(2))
  for (const { revisions } of lines) await expect.poll(revisions).toEqual([1, 2])
  const { code, took } = await program.stop(signal)
  expect(code).toBe(0)
  // Nothing goes on that it would have to wait for.
  expect(took).toBeLessThan(8 * second)
  // The connections end, and nothing tells the pages to give up: they come back by themselves.
  for (const { ended, kinds } of lines) {
    await ended
    expect(kinds()).not.toContain('closed')
  }
  await expect(program.fetch('/healthz')).rejects.toThrow()
  await program.again()
  expect(await base.deal()).toBe(2)
})

test('a page goes on where it was after the server ended or was killed', async () => {
  const base = await newBase(page),
    before = await base.revision(),
    heard: number[] = []
  const line = async () =>
    listenTo(
      await program.fetch(`${base.path}/live?after=${before}`, {
        headers: { Cookie: program.cookie, ...(heard.length > 0 && { 'Last-Event-ID': String(heard.at(-1)) }) },
      }),
    )
  for (const end of ['stop', 'kill'] as const) {
    const one = await line()
    await base.edit(setDeal(2))
    await base.edit(setDeal(3))
    await expect.poll(() => one.revisions().at(-1)).toBe(await base.revision())
    // Made while nobody tells this page any more: it left before the server did.
    const missed = await line()
    await missed.leave()
    const last = await base.edit(setDeal(4))
    await program[end]()
    // The connection ends with the server, and nothing says that the page should give up.
    await one.ended
    expect(one.isOver()).toBe(true)
    expect(one.kinds()).not.toContain('closed')
    heard.push(...one.revisions())
    expect(heard.at(-1)).toBeLessThanOrEqual(last.revision)
    await program.again()
  }
  const { revision } = await base.edit(setDeal(5)),
    end = await line()
  await expect.poll(() => end.revisions().at(-1)).toBe(revision)
  expect([...heard, ...end.revisions()]).toEqual(Array.from({ length: revision - before }, (_, at) => before + 1 + at))
})

test('a request that waits for somebody else hears that the server stops, and nothing of it is left', async () => {
  const base = await newBase(page),
    revision = await base.revision()
  const answer = page('POST', `${base.path}/syncs`, {
    ...{ name: 'Stock', csv: { url: `http://${far.host}/stock.csv`, minutes: 60 } },
  })
  await expect.poll(far.waiting).toBe(1)
  const { code, took } = await program.stop()
  expect([await answer, code]).toMatchObject([{ status: 503 }, 0])
  expect(took).toBeLessThan(8 * second)
  await program.again()
  expect(await base.revision()).toBe(revision)
  expect((await page('GET', `${base.path}/syncs`)).body.syncs).toEqual([])
})

test('a change that was sent at that moment is there with all that it sets off, or not at all', async () => {
  const base = await newBase(page)
  await base.edit(...greeting.setUp)
  const revision = await base.revision(),
    change = sent('change-1234', revision, [greeting.comes]),
    answer = outcome(page('POST', `${base.path}/changes`, change))
  await sleep(30)
  expect((await program.stop()).code).toBe(0)
  await answer
  await program.again()
  const isThere = (await base.revision()) > revision
  expect(await base.runs()).toHaveLength(isThere ? greeting.workflows : 0)
  // Sent again it gets the same answer, and sets off nothing a second time.
  const again = await page('POST', `${base.path}/changes`, change)
  expect([again.status, again.body.change?.revision]).toEqual([200, revision + 1])
  expect(await base.runs()).toHaveLength(greeting.workflows)
  expect(await base.texts('t_log')).toHaveLength(greeting.workflows * greeting.people)
})

test('it does not wait for a far server, and for mail no longer than ten seconds', async () => {
  const base = await newBase(page)
  await base.edit(
    posts('Slow', `http://${far.host}/slow`),
    posts('Mail', '', { steps: [{ kind: 'email', to: 'ada@example.com', subject: 'Hi', text: '{Name}' }] }),
  )
  const press = async (workflow: string) =>
    expect((await page('POST', `${base.path}/press`, { workflow, records: ['r_ada'] })).status).toBe(200)
  await press('w_Slow')
  await expect.poll(far.waiting).toBe(1)
  const quick = await program.stop()
  expect(quick.code).toBe(0)
  expect(quick.took).toBeLessThan(8 * second)

  await program.again()
  await expect.poll(far.waiting).toBe(1)
  await press('w_Mail')
  await expect.poll(mail.calls).toBe(1)
  const slow = await program.stop()
  expect(slow.code).toBe(0)
  expect(slow.took).toBeGreaterThan(8 * second)
  expect(slow.took).toBeLessThan(20 * second)
  // Neither of them is lost.
  expect(await program.rows('SELECT tries FROM sends WHERE base = $1', [base.id])).toEqual([{ tries: 0 }, { tries: 0 }])
})
