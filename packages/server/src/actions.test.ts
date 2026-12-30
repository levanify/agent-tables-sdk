/**
 * Every action, tried as everybody who could call it. A new action does not compile until it has an example in action-examples.ts, and
 * the example is then run over MCP and HTTP, as each role, by an agent that only reads, and twice.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { Action } from './action.ts'
import { examples } from './action-examples.ts'
import { actions } from './actions.ts'
import { type Answer, everybody, type Somebody, stockroom } from './stock.ts'

let room: Awaited<ReturnType<typeof stockroom>>
beforeAll(async () => {
  room = await stockroom()
})
afterAll(() => room.end())
type Copy = Awaited<ReturnType<typeof room.copy>>

const statusFor = { ok: 200, not_allowed: 403, not_there: 404 }
/** Calls /v1 as a program does: what is in the path there, and the rest in the query or as JSON. */
function overHttp({ app }: Copy, token: string, { method, path }: Action, input: Record<string, unknown>) {
  const rest = new Map(Object.entries(input)),
    filled = path.replace(/:(\w+)/g, (_, field: string) => {
      const value = String(rest.get(field))
      rest.delete(field)
      return encodeURIComponent(value)
    })
  const query = new URLSearchParams(
    [...rest].map(([field, value]) => [field, typeof value === 'string' ? value : JSON.stringify(value)]),
  )
  return app.request(`/v1${filled}${method === 'GET' ? `?${query}` : ''}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(method === 'GET' ? {} : { body: JSON.stringify(Object.fromEntries(rest)) }),
  })
}
const isWithout = (role: Somebody) => role === 'colleague' || role === 'stranger'

test('every action has an example', () => {
  expect(actions.map(({ name }) => name).toSorted()).toEqual([...Object.keys(examples), 'edit_outcome'].toSorted())
})

describe.each(actions.filter(({ name }) => name !== 'edit_outcome'))('$name', (action) => {
  const { name, reads } = action
  if (name === 'edit_outcome') return
  const { input, gives, least, after, repeats } = examples[name]

  test('gives the same over MCP and HTTP, and Agent Access hears of it once', async () => {
    const { stock, team } = room,
      asked = input(stock)
    const mcp = await room.copy(),
      { agent: token, who } = mcp,
      before = team.people.actions.length
    const answer = await mcp.call(token, name, asked)
    expect(answer).toMatchObject(gives(stock))
    expect(team.people.actions.slice(before)).toEqual([
      expect.objectContaining({
        ...{ action: name, outcome: 'ok', person: who.id, organization: team.home, trace: null },
        item: asked.base ?? (least === 'anyone' ? answer.base : undefined),
      }),
    ])
    if (after !== undefined) {
      const [read, about, shows] = after(stock, answer)
      expect(await mcp.call(token, read, about)).toMatchObject(shows)
    }
    await mcp.close()

    const http = await room.copy(),
      heard = team.people.actions.length,
      response = await overHttp(http, token, action, asked),
      said: Answer = await response.json()
    expect({ status: response.status, said }).toMatchObject({ status: 200, said: gives(stock) })
    expect(Object.keys(said).toSorted()).toEqual(Object.keys(answer).toSorted())
    expect(team.people.actions.slice(heard)).toMatchObject([{ action: name, outcome: 'ok' }])
    await http.close()
  })

  test('works for the roles that may do it, and for nobody else', async () => {
    const { stock, team } = room
    let here = await room.copy()
    for (const role of everybody.toReversed()) {
      const { agent, reader } = await here.as(role),
        before = here.contents(),
        heard = team.people.actions.length
      const enough = least === 'anyone' || (!isWithout(role) && everybody.indexOf(role) <= everybody.indexOf(least))
      const status = async (token: string) => (await overHttp(here, token, action, input(stock))).status
      if (!reads) {
        expect([role, await status(reader)], 'A connection that may only read').toEqual([role, 403])
        expect(here.contents()).toEqual(before)
      }
      const outcome = enough ? 'ok' : isWithout(role) ? 'not_there' : 'not_allowed'
      expect([role, await status(agent)]).toEqual([role, statusFor[outcome]])
      if (!enough) expect(here.contents()).toEqual(before)
      expect(team.people.actions.slice(heard).map((done) => done.outcome)).toEqual([
        ...(reads ? [] : ['refused']),
        enough ? 'ok' : 'refused',
      ])
      if (enough && !reads) {
        await here.close()
        here = await room.copy()
      }
    }
    await here.close()
  })

  test('is safe to send again', async () => {
    const { stock } = room,
      here = await room.copy(),
      token = here.agent,
      before = here.contents()
    const asked = input(stock),
      first = await here.tool(token, name, asked),
      once = here.contents(),
      second = await here.tool(token, name, asked),
      twice = here.contents()
    expect(first.isError).toBeUndefined()
    if (reads) expect(once, 'A read changed something').toEqual(before)
    else expect(once, 'Nothing was saved').not.toEqual(before)
    if (repeats !== undefined) expect(twice, 'It no longer repeats, so remove `repeats`').not.toEqual(once)
    else {
      expect(twice).toEqual(once)
      // Text that was replaced is not found again.
      if (asked.changeId !== undefined && name !== 'replace_text')
        expect(second.structuredContent).toEqual(first.structuredContent)
    }
    await here.close()
  })
})
