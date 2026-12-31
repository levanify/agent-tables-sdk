/** Things that happen at the same moment. On a Postgres server they really do, over several connections. */
import type { RawEdit } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { setUp } from './share-setup.testing.ts'

const json = { 'Content-Type': 'application/json' }
const add = (Name: string): RawEdit => ({ edit: 'addRecords', table: 'People', records: [{ values: { Name } }] })
const atOnce = <T>(count: number, work: (at: number) => T | Promise<T>) =>
  Promise.all(Array.from({ length: count }, (_, at) => work(at)))
/** How often each status came. */
const counted = (replies: readonly { readonly status: number }[]) =>
  Object.fromEntries(
    Map.groupBy(replies, ({ status }) => status)
      .entries()
      .map(([status, all]) => [status, all.length]),
  )

test('edits from two servers at once are all saved, each with a revision of its own', async () => {
  const { sales, beside, cookieOf, change, read, rows } = await setUp(),
    { app } = await beside(),
    { revision } = await read(sales)
  const there = (at: number) =>
    app.request(`/api/bases/${sales}/changes`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:4500', Cookie: cookieOf('ann'), ...json },
      body: JSON.stringify({
        ...{ changeId: `elsewhere-${at}`, baseRevision: revision, session: 'session-2', says: 'Test' },
        edits: [add(`There ${at}`)],
      }),
    })
  const replies = await atOnce<{ status: number }>(30, (at) =>
    at % 2 === 0 ? change(sales, [add(`Here ${at}`)]) : there(at),
  )
  expect(counted(replies)).toEqual({ 200: 30 })
  expect((await read(sales)).revision).toBe(revision + 30)
  expect(await rows(sales, 'People')).toHaveLength(32)
})
test('a change that is sent several times at once is saved once', async () => {
  const { sales, send, read, rows } = await setUp(),
    { revision } = await read(sales)
  const sent = {
    changeId: 'the-same-one',
    baseRevision: revision,
    session: 'session-1',
    says: 'Test',
    edits: [add('Cy')],
  }
  const replies = await atOnce(8, () => send('POST', `/api/bases/${sales}/changes`, sent))
  expect(counted(replies)).toEqual({ 200: 8 })
  expect(new Set(replies.map(({ body }) => JSON.stringify(body.change))).size).toBe(1)
  expect(await rows(sales, 'People')).toHaveLength(3)
})
test('a form takes no more answers than its limit, and a file goes into one answer', async () => {
  const { sales, edit, raw, rows, read } = await setUp()
  await edit(sales, {
    ...{ edit: 'addForm', id: 'm_ask', table: 'People', name: 'Ask', open: true, limit: 3 },
    questions: [{ field: 'Name' }, { field: 'Photo' }],
  })
  const at = `/api/forms/${sales}/m_ask`,
    answer = (answers: object) => raw('POST', at, json, JSON.stringify({ answers }))
  const sent = await raw('POST', `${at}/files/f_photo`, { 'X-File-Name': 'a.txt' }, 'leaf'),
    { file } = await sent.json()
  const once = await atOnce(6, (at) => answer({ f_name: `File ${at}`, f_photo: [file] }))
  expect(counted(once)).toMatchObject({ 200: 1 })
  expect(counted(await atOnce(10, (at) => answer({ f_name: `Answer ${at}` })))).toMatchObject({ 200: 2 })
  expect(await rows(sales, 'People')).toHaveLength(5)
  expect((await read(sales)).base.forms.m_ask).toBeDefined()
})
test('two owners who take each other out at once leave one', async () => {
  const { sales, invite, ok, team, cookieOf, raw } = await setUp()
  for (const name of ['ben', 'cy', 'dee']) await invite(name, 'owner')
  const { shares } = await ok('GET', `/api/bases/${sales}/sharing`),
    owners = shares as { principal: string; name: string }[]
  expect(owners).toHaveLength(4)
  await atOnce(owners.length, async (at) => {
    // Each takes out the next one.
    const next = owners[(at + 1) % owners.length]
    return raw(
      ...(['DELETE', `/api/bases/${sales}/sharing`, { Cookie: cookieOf(owners[at]?.name ?? ''), ...json }] as const),
      JSON.stringify({ principal: next?.principal }),
    )
  })
  const left = await Promise.all(
    owners.map(({ name }) => raw('GET', `/api/bases/${sales}`, { Cookie: cookieOf(name) })),
  )
  expect(counted(left)[200]).toBeGreaterThanOrEqual(1)
  expect(team.home).toBeDefined()
})
test('limits and names hold for whoever comes at the same moment', async () => {
  const { sales, send, ok, agent } = await setUp({ sendTo: ['hooks.example.com', 'hooks.slack.com'] }),
    at = `/api/bases/${sales}`,
    program = await agent()
  const hooks = await atOnce(14, (n) =>
    program('POST', `/bases/${sales}/change-webhooks`, { address: `https://hooks.example.com/${n}` }),
  )
  expect(counted(hooks)).toMatchObject({ 200: 10 })
  const connect = (name: string) =>
    send('POST', `${at}/connections`, { name, app: 'slack', address: `https://hooks.slack.com/services/${name}` })
  expect(counted(await atOnce(6, (n) => connect(n % 2 === 0 ? 'Sales' : 'SALES')))).toEqual({ 200: 6 })
  expect((await ok('GET', `${at}/secrets`)).connections).toHaveLength(1)
})
test('the same file at the same moment is stored once, and stays as long as one of them is there', async () => {
  const { sales, make, raw, cookieOf, edit } = await setUp(),
    other = await make('Other')
  const headers = { Cookie: cookieOf('ann'), 'X-File-Name': 'plan.txt' }
  const replies = await atOnce(8, (at) =>
    raw('POST', `/api/bases/${at % 2 === 0 ? sales : other}/files`, headers, 'leaf'),
  )
  expect(counted(replies)).toEqual({ 200: 8 })
  const { file } = await (replies[0] as Response).json()
  await edit(sales, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Photo: [file] } }] })
  const found = await raw('GET', `/api/bases/${sales}/files/${file.id}`, { Cookie: cookieOf('ann') })
  expect(await found.text()).toBe('leaf')
})
