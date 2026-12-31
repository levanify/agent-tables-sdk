/** Synced tables, AI fields and notifications, where the program is killed in the middle of them. */
import { beforeAll, expect, test } from 'vitest'
import {
  type Answer,
  addPerson,
  company,
  day,
  forAll,
  type Got,
  hour,
  minute,
  newBase,
  Program,
  type Reaction,
  receiver,
  setDeal,
  sleep,
} from './support.ts'

let program: Program
let far: Awaited<ReturnType<typeof receiver>>
const answerOfAi = {
  body: JSON.stringify({
    ...{ id: 'msg_1', type: 'message', role: 'assistant', model: 'test', stop_reason: 'end_turn', stop_sequence: null },
    ...{ content: [{ type: 'text', text: '{"value":"In short"}' }], usage: { input_tokens: 1, output_tokens: 1 } },
  }),
  type: 'application/json',
}
const csv = (text: string) => ({ body: `Code,Count\n${text}\n`, type: 'text/csv' })
const reactions: Readonly<Record<string, readonly Reaction[]>> = {
  '/v1/messages': ['waits', answerOfAi],
  '/stock.csv': [csv('A1,1'), 'waits', csv('A1,3')],
}
const at = (url: string): readonly Got[] => far.got.filter((one) => one.url === url)
beforeAll(async () => {
  const [started, end] = await forAll(async () => {
    far = await receiver(({ url }) => reactions[url]?.[at(url).length] ?? 500)
    return Program.start({ SEND_TO: far.host, AI_KEY: 'only a test', AI_URL: `http://${far.host}` })
  })
  program = started
  return end
})
const page = (method: string, path: string, body?: unknown) => program.page(method, path, body)
const rowsOf = async (base: { read: () => Promise<Answer> }, name: string): Promise<readonly unknown[]> => {
  const table = Object.values((await base.read()).base.tables as Record<string, Answer>).find(
    (one) => one.name === name,
  )
  return Object.values(table.records as Record<string, Answer>).map(({ values }) => Object.values(values).join(' '))
}

test('a question to AI that was on its way is asked again after a kill, counted twice today, and written once', async () => {
  const base = await newBase(page)
  await base.edit({
    ...{ edit: 'addField', table: 'People' },
    field: { id: 'f_sum', name: 'Summary', kind: 'text', ai: { prompt: 'Sum up {Name}', when: 'hand' } },
  })
  const asked = await page('POST', `${base.path}/ai`, { table: 'People', field: 'f_sum', records: ['r_ada'] })
  expect(asked.body).toMatchObject({ asked: 1 })
  await expect.poll(() => at('/v1/messages')).toHaveLength(1)
  await program.kill()
  await program.again()
  const summary = async () => (await base.read()).base.tables.t_people.records.r_ada.values.f_sum
  await expect.poll(summary).toBe('In short')
  const [first, second] = at('/v1/messages').map(({ body }) => JSON.parse(body).messages)
  expect(second).toEqual(first)
  const state = async () => (await page('GET', `${base.path}/ai`)).body
  await expect.poll(state).toMatchObject({ fields: [], usedToday: 2 })
  const { changes } = (await page('GET', `${base.path}/history`)).body
  expect(changes.filter(({ via }: Answer) => via === 'ai')).toHaveLength(1)
  // It is not asked a third time.
  await program.stop()
  await program.again()
  await sleep(200)
  expect(at('/v1/messages')).toHaveLength(2)
})

test('a table that follows another base is brought up to a change that was answered just before a kill', async () => {
  const source = await newBase(page),
    target = await newBase(page)
  const view = Object.keys((await source.read()).base.tables.t_people.views)[0]
  const added = await page('POST', `${target.path}/syncs`, {
    ...{ name: 'Copied', view: { base: source.id, table: 't_people', view } },
  })
  expect(added.status).toBe(200)
  await source.edit(setDeal(2), addPerson('Grace'))
  await program.kill()
  await program.again(minute)
  await expect.poll(async () => (await rowsOf(target, 'Copied')).toSorted()).toEqual(['Ada 2', 'Grace'])
  const revision = await target.revision()
  // And nothing is written again where nothing differs.
  await program.kill()
  await program.again(2 * hour)
  await source.read()
  await sleep(200)
  expect(await target.revision()).toBe(revision)
  await program.stop()
  await program.again()
})

test('today a table whose source was being read when the program was killed waits until the next time', async () => {
  const base = await newBase(page),
    asked = { name: 'Stock', csv: { url: `http://${far.host}/stock.csv`, match: 'Code', minutes: 60 } }
  expect((await page('POST', `${base.path}/syncs`, asked)).status).toBe(200)
  expect(await rowsOf(base, 'Stock')).toEqual(['A1 1'])
  await program.kill()
  await program.again(61 * minute)
  await expect.poll(() => at('/stock.csv')).toHaveLength(2)
  await program.kill()
  await program.again(62 * minute)
  await sleep(300)
  expect(at('/stock.csv')).toHaveLength(2)
  expect(await rowsOf(base, 'Stock')).toEqual(['A1 1'])
  // Nothing says so either.
  const { syncs } = (await page('GET', `${base.path}/syncs`)).body
  expect(syncs).toMatchObject([{ problem: null }])
  await program.kill()
  await program.again(125 * minute)
  await expect.poll(() => rowsOf(base, 'Stock')).toEqual(['A1 3'])
  await program.stop()
  await program.again()
})

test('what somebody was told is there after a kill, once', async () => {
  const base = await newBase(page)
  const { id } = (await page('GET', '/api/me')).body.person
  await base.edit(
    { edit: 'addField', table: 'People', field: { id: 'f_owner', name: 'Owner', kind: 'person' } },
    {
      ...{ edit: 'addWorkflow', table: 'People', id: 'w_give', name: 'Give', when: 'pressed' },
      steps: [{ kind: 'set', values: { Owner: [id] } }],
    },
  )
  expect((await page('POST', `${base.path}/press`, { workflow: 'w_give', records: ['r_ada'] })).status).toBe(200)
  const told = async () => (await page('GET', '/api/inbox')).body
  await expect.poll(told).toMatchObject({ unread: 1, items: [{ kind: 'assigned', record: 'r_ada', who: ['Give'] }] })
  await program.kill()
  await program.again()
  expect(await told()).toMatchObject({ unread: 1, items: [{ kind: 'assigned', record: 'r_ada', who: ['Give'] }] })
})

test('today a mail about news that was on its way when the program ended is not sent again', async () => {
  const mails: string[] = []
  let arrive = (): void => undefined
  const here = await company({
      mail: ({ to, text }) => {
        mails.push(`${to}: ${/"([^"]*)"/.exec(text)?.[1] ?? text}`)
        return new Promise<void>((done) => {
          arrive = done
        })
      },
    }),
    base = await newBase(here.page('ann'))
  await here.share(base.id, 'ben', 'editor')
  const mention = (text: string) =>
    base.edit({ edit: 'addComment', table: 'People', record: 'r_ada', text: `<@${here.enter('ben').id}> ${text}` })
  await mention('one')
  void here.clock.pass(6 * minute)
  await expect.poll(() => mails).toHaveLength(1)
  // Another program goes on with the database, while this one never hears how it went.
  const arrived = arrive
  await here.start()
  void here.clock.pass(day)
  await sleep(200)
  expect(mails).toHaveLength(1)
  // What comes later is told, and the line in the page is still there.
  await mention('two')
  void here.clock.pass(hour)
  await expect.poll(() => mails).toHaveLength(2)
  expect((await here.page('ben')('GET', '/api/inbox')).body.unread).toBe(2)
  arrive()
  arrived()
})
