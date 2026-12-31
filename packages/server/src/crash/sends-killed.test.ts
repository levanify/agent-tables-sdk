/** Messages of workflows and reports of changes, where the program is killed or ended while they are on their way. */
import { createHmac } from 'node:crypto'
import { beforeAll, expect, test } from 'vitest'
import {
  type Answer,
  forAll,
  type Got,
  minute,
  newBase,
  Program,
  posts,
  type Reaction,
  receiver,
  second,
  setDeal,
} from './support.ts'

let program: Program
let far: Awaited<ReturnType<typeof receiver>>
/** What the far side does with the requests to one address, one after another. After that it takes them. */
const reactions: Readonly<Record<string, readonly Reaction[]>> = {
  '/held': ['waits', 'waits'],
  '/failing': [500, 503],
  '/hook': ['waits'],
}
const at = (url: string): readonly Got[] => far.got.filter((one) => one.url === url)
beforeAll(async () => {
  const [started, end] = await forAll(async () => {
    far = await receiver(({ url }) => reactions[url]?.[at(url).length] ?? 200)
    return Program.start({ SEND_TO: far.host })
  })
  program = started
  return end
})
const page = (method: string, path: string, body?: unknown) => program.page(method, path, body)
async function newOffice(...edits: readonly object[]) {
  const base = await newBase(page)
  if (edits.length > 0) await base.edit(...edits)
  const run = async (workflow: string): Promise<Answer> =>
    (await base.runs()).find((one) => one.workflow === `w_${workflow}`)
  const press = async (workflow: string, records = ['r_ada']) =>
    expect((await page('POST', `${base.path}/press`, { workflow: `w_${workflow}`, records })).status).toBe(200)
  return { base, run, press, waits: async () => program.rows('SELECT id, tries FROM sends WHERE base = $1', [base.id]) }
}
const to = (path: string) => `http://${far.host}${path}`
const keys = (url: string) => new Set(at(url).map(({ headers }) => headers['idempotency-key']))

test('a message keeps its key over a kill and an end while it is on its way, and is gone once it arrived', async () => {
  const { base, run, press, waits } = await newOffice(
    posts('Held', to('/held')),
    posts('Failing', to('/failing')),
    posts('Quick', to('/quick')),
  )
  for (const one of ['Quick', 'Failing', 'Held']) await press(one)
  await expect.poll(() => at('/held')).toHaveLength(1)
  await expect.poll(async () => (await run('Quick')).waiting).toBe(0)
  await expect.poll(async () => (await run('Failing')).steps[0].again).toBeDefined()
  await program.kill()
  // A request that nobody answered counts as no try.
  const [failing, held] = [[...keys('/failing')][0], [...keys('/held')][0]]
  const kept = (tries: number) =>
    new Set([
      { id: failing, tries },
      { id: held, tries: 0 },
    ])
  expect(new Set(await waits())).toEqual(kept(1))

  // It goes on with what was on its way, and with what failed once that is due.
  await program.again(11 * second)
  await expect.poll(() => at('/held')).toHaveLength(2)
  await expect.poll(async () => (await run('Failing')).steps[0].problem).toContain('503')
  expect((await program.stop()).code).toBe(0)
  expect(new Set(await waits())).toEqual(kept(2))

  await program.again(2 * minute)
  for (const one of ['Held', 'Failing']) await expect.poll(async () => (await run(one)).waiting).toBe(0)
  expect(await base.runs()).toHaveLength(3)
  for (const { problem } of await base.runs()) expect(problem).toBeNull()
  expect((await program.stop()).code).toBe(0)
  expect(await waits()).toEqual([])
  expect([at('/quick').length, at('/failing').length, at('/held').length]).toEqual([1, 3, 3])
  expect([keys('/quick').size, keys('/failing').size, keys('/held').size]).toEqual([1, 1, 1])
  expect(new Set(far.got.map(({ body }) => body))).toEqual(new Set(['"Ada"']))
  await program.again()
})

test('a normal end in the middle of many messages loses none, and repeats at most what was on its way', async () => {
  const names = Array.from({ length: 40 }, (_, at) => `Person ${at}`)
  const { run, press } = await newOffice(posts('Many', to('/many')), {
    ...{ edit: 'addRecords', table: 'People' },
    records: names.map((Name, at) => ({ id: `r_p${at}`, values: { Name } })),
  })
  await press(
    'Many',
    names.map((_, at) => `r_p${at}`),
  )
  const { code } = await program.stop(),
    before = at('/many').length
  expect(code).toBe(0)
  await program.again()
  await expect.poll(async () => (await run('Many')).waiting).toBe(0)
  const got = at('/many')
  expect([...new Set(got.map(({ body }) => body))].toSorted()).toEqual(names.map((name) => `"${name}"`).toSorted())
  // One key for each record, and the same one if it comes again. Two are on their way at once for a base.
  expect(new Set(got.map(({ headers, body }) => `${headers['idempotency-key']} ${body}`)).size).toBe(names.length)
  expect(got.length - names.length).toBeLessThanOrEqual(Math.min(2, before))
})

test('a report that was on its way comes again as the same one, before those after it', async () => {
  const { base } = await newOffice()
  const added = await program.agent('POST', `${base.v1}/change-webhooks`, { address: to('/hook') }),
    secret = String(added.body.secret)
  for (const deal of [2, 3, 4]) await base.edit(setDeal(deal))
  await expect.poll(() => at('/hook')).toHaveLength(1)
  await program.kill()
  const waiting = await program.rows('SELECT turn, tries FROM reports ORDER BY turn')
  expect(waiting).toEqual([1, 2, 3].map((turn) => ({ turn, tries: 0 })))
  await program.again()
  const hooks = async () => (await program.agent('GET', `${base.v1}/change-webhooks`)).body.hooks
  await expect.poll(hooks).toMatchObject([{ waiting: 0 }])
  const got = at('/hook'),
    reports = got.map(({ body }) => JSON.parse(body))
  expect(reports.map(({ changes }) => changes[0].values.Deal)).toEqual([2, 2, 3, 4])
  expect(got[1]?.body).toBe(got[0]?.body)
  const id = got.map(({ headers }) => String(headers['webhook-id']))
  expect(id[1]).toBe(id[0])
  expect(new Set(id).size).toBe(3)
  for (const { headers, body } of got) {
    const signed = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64'))
      .update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${body}`)
      .digest('base64')
    expect(headers['webhook-signature']).toBe(`v1,${signed}`)
  }
  await program.stop()
  await program.again()
  await base.edit(setDeal(5))
  await expect.poll(() => at('/hook')).toHaveLength(5)
})
