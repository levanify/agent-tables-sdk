/** What Agent Access hears of the calls that do not work, and what the caller hears. */
import { type Entered, type Product, perform, product, reply } from '@agent-kit/product/effect'
import { Context, Effect } from 'effect'
import { beforeAll, expect, test, vi } from 'vitest'
import { actions } from './actions/index.ts'
import { crew } from './crew.ts'
import { tables } from './edge/programs.ts'
import { origin, stockroom } from './stock.ts'

let room: Awaited<ReturnType<typeof stockroom>>
beforeAll(async () => {
  room = await stockroom()
})

test('Agent Access hears of a call that was refused, with its trace and nothing that somebody wrote', async () => {
  const { stock, team } = room,
    here = await room.copy(),
    { agent, reader } = await here.as('viewer'),
    trace = '0af76519-16cd-43dd-8448-eb211c80319c',
    headers = { 'X-Kit-Trace': trace },
    heard = team.people.actions.length
  const secret = 'Words of a person'
  const answers = [
    await here.tool(agent, 'rename_base', { base: stock.base, title: secret }, headers),
    await here.tool(agent, 'read_base', { base: secret }, headers),
    await here.tool(agent, 'rename_base', { base: stock.base, title: 5, [secret]: secret }, headers),
    await here.tool(reader, 'rename_base', { base: stock.base, title: secret }, headers),
  ]
  expect(answers.map((one) => one.structuredContent.refused)).toEqual([
    'not_allowed',
    'not_there',
    'invalid',
    'not_allowed',
  ])
  const told = team.people.actions.slice(heard)
  expect(told).toEqual(
    ['rename_base', 'read_base', 'rename_base', 'rename_base'].map((action) =>
      expect.objectContaining({ action, outcome: 'refused', trace, person: here.who.id, organization: team.home }),
    ),
  )
  expect(told.map(({ item }) => item)).toEqual([stock.base, undefined, stock.base, stock.base])
  expect(told.every(({ ms }) => typeof ms === 'number' && ms >= 0)).toBe(true)
  expect(JSON.stringify(told)).not.toContain(secret)
  await here.close()
})

test('a panel that looks for news is no agent that did something, but what it changes is reported', async () => {
  const { people, home, join, agent: allow } = crew(origin),
    headers = { Authorization: `Bearer ${allow(join('Ann'))}` },
    identity = await people.agent(new Request(`${origin}/mcp`, { headers }))
  if (identity instanceof Response) throw new Error('Nobody')
  const entered: Entered<never> = {
    scopes: identity.scopes,
    services: Context.empty(),
    record: (done) => Effect.sync(() => people.record(identity, done)),
  }
  const [read, write] = ['read_base', 'edit_base'].map((name) => actions.find((one) => one.name === name))
  if (read === undefined || write === undefined) throw new Error('No such action')
  const run = () => Effect.succeed(reply({ base: 'x' }, {}))
  for (const action of [read, write] as const) {
    for (const hidden of [true, false])
      await Effect.runPromise(
        perform(tables as unknown as Product<never>, { ...action, hidden, run }, entered, {}, null),
      )
  }
  expect(people.actions).toMatchObject(
    ['read_base', 'edit_base', 'edit_base'].map((action) => ({ action, organization: home })),
  )
  // Agent Kit and chat apps keep it from the model.
  const [shown] = product({ ...tables, actions: [{ ...read, hidden: true }] }).tools
  expect(shown?.tool).toMatchObject({ _meta: { ui: { visibility: ['app'] } } })
})

test('a call that breaks is reported as failed, and its cause stays here', async () => {
  const { stock, team } = room,
    here = await room.copy(),
    said = vi.spyOn(console, 'error').mockImplementation(() => undefined),
    heard = team.people.actions.length
  // Nothing can be read any more.
  await here.close()
  const answer = await here.tool(here.agent, 'read_base', { base: stock.base })
  expect(answer).toMatchObject({ isError: true, content: [{ text: 'Something went wrong here. Try again' }] })
  expect(said).toHaveBeenCalledWith('An MCP tool failed:', expect.any(Error))
  const response = await here.app.request(`/v1/bases/${stock.base}`, {
    headers: { Authorization: `Bearer ${here.agent}` },
  })
  expect([response.status, await response.json()]).toEqual([
    500,
    { refused: 'broken', message: 'Something went wrong here. Try again' },
  ])
  said.mockRestore()
  expect(team.people.actions.slice(heard)).toMatchObject([
    { action: 'read_base', outcome: 'failed', item: stock.base },
    { action: 'read_base', outcome: 'failed', item: stock.base },
  ])
})

test('it stops only when Agent Access has heard of everything', async () => {
  const { team } = room
  let hasHeard = (): void => undefined
  const recorded = vi
    .spyOn(team.people, 'recorded')
    .mockReturnValue(new Promise((resolve) => (hasHeard = () => resolve(undefined))))
  const here = await room.copy()
  let isClosed = false
  const closing = here.close().then(() => (isClosed = true))
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect([recorded.mock.calls.length, isClosed]).toEqual([1, false])
  hasHeard()
  await closing
  expect(isClosed).toBe(true)
  recorded.mockRestore()
})

test('an old revision cannot write over what somebody else did since', async () => {
  const { stock, team, ann } = room,
    here = await room.copy(),
    edits = [{ edit: 'setValues', table: 'Teas', records: [{ id: 'r_sencha', values: { Left: 9 } }] }],
    asked = { base: stock.base, revision: 1, says: 'Count', edits }
  const before = await here.contents()
  // Ben counted since revision 1. Not even he may, because another chat of his may have done it.
  for (const token of [team.agent(ann), here.agent])
    expect(await here.tool(token, 'edit_base', asked)).toMatchObject({
      isError: true,
      structuredContent: { refused: 'changed_since' },
    })
  expect(await here.contents()).toEqual(before)
  const other = [{ edit: 'setValues', table: 'Teas', records: [{ id: 'r_assam', values: { Left: 9 } }] }]
  expect(await here.tool(here.agent, 'edit_base', { ...asked, edits: other })).toMatchObject({
    structuredContent: { revision: stock.revision + 1 },
  })
  await here.close()
})
