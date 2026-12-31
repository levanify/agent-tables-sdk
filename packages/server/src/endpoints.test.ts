/**
 * Every address that a page or a visitor uses, tried as everybody who could ask. A new route fails here until it has an
 * example. The addresses for agents and programs are in actions.test.ts.
 */
import { beforeAll, describe, expect, test } from 'vitest'
import { examples as tried } from './action-examples.ts'
import { type ActionName, actions } from './actions.ts'
import { type Example, elsewhere, examples } from './endpoint-examples.ts'
import { type Answer, everybody, type Somebody, stockroom } from './stock.ts'

let room: Awaited<ReturnType<typeof stockroom>>
beforeAll(async () => {
  room = await stockroom()
})
type Copy = Awaited<ReturnType<typeof room.copy>>

async function ask(here: Copy, route: string, who?: Copy['who'], stock = room.stock) {
  const { team } = room,
    { at, query, sends, onShelf } = examples[route] ?? { gives: () => ({}) },
    [method = '', pattern = ''] = route.split(' ')
  const parts = { id: onShelf ? stock.shelf : stock.base, ...at?.(stock) }
  const path = pattern.replace(/:(\w+\??)/g, (_, part: keyof typeof parts) => encodeURIComponent(parts[part])),
    told = sends?.(stock)
  const principal = { 'the colleague': here.colleague, 'the asker': who }
  const response = await here.page(
    who,
    method,
    `${path}${query?.(stock) ?? ''}`,
    typeof told === 'object' && told !== null && 'principal' in told
      ? { ...told, principal: principal[told.principal as keyof typeof principal]?.in(team.home) }
      : told,
  )
  return { status: response.status, text: await response.text() }
}
function expectAnswer(text: string, wanted: object | string) {
  if (typeof wanted === 'string') expect(text).toContain(wanted)
  else {
    const said: Answer = JSON.parse(text)
    expect(said).toMatchObject(wanted)
  }
}
/** From the one that may do everything. */
const roles: readonly string[] = everybody
const isWithout = (role: Somebody) => role === 'colleague' || role === 'stranger'

test('every address has an example', async () => {
  const { app, close } = await room.copy()
  const forAgents = new Set(actions.map(({ method, path }) => `${method} /v1${path}`)),
    served = app.routes
      // The others with a * or for every method stand before an address, and are none.
      .filter(({ method, path }) => method !== 'ALL' || path === '/mcp')
      .map(({ method, path }) => `${method} ${path}`)
      .filter((route) => !forAgents.has(route))
  expect([...new Set(served)].toSorted()).toEqual([...Object.keys(examples), ...Object.keys(elsewhere)].toSorted())
  await close()
})

const isFor = (wanted: (least: Example['least']) => boolean) =>
  Object.entries(examples).filter(([, { least }]) => wanted(least))

describe.each(isFor((least) => least === 'open'))('%s', (route, { gives, saves }) => {
  test('is open to somebody without an account', async () => {
    const here = await room.copy(),
      before = await here.contents()
    const { text } = await ask(here, route),
      now = await here.contents()
    expectAnswer(text, gives(room.stock))
    if (saves) expect(now, 'Nothing was saved').not.toEqual(before)
    else expect(now, 'Something was saved').toEqual(before)
    await here.close()
  })
})

describe.each(isFor((least) => least !== 'open'))('%s', (route, { gives, least, saves }) => {
  test('answers whoever may ask, and nobody else', async () => {
    let here = await room.copy()
    const nothing = await here.contents()
    expect((await ask(here, route)).status, 'Somebody who is not signed in').toBe(401)
    expect(await here.contents()).toEqual(nothing)
    for (const role of everybody.toReversed()) {
      const { who } = await here.as(role),
        before = await here.contents(),
        { status, text } = await ask(here, route, who)
      const isEnough = least === 'account' || (!isWithout(role) && everybody.indexOf(role) <= roles.indexOf(least))
      if (isEnough) {
        expect([role, status, text]).toEqual([role, 200, text])
        expectAnswer(text, gives(room.stock))
      } else expect([role, status]).toEqual([role, isWithout(role) ? 404 : 403])
      const now = await here.contents()
      if (isEnough && (saves === true || (saves === 'ben' && !isWithout(role))))
        expect(now, 'Nothing was saved').not.toEqual(before)
      else expect(now, 'Something was saved').toEqual(before)
      if (isEnough && saves) {
        await here.close()
        here = await room.copy()
      }
    }
    await here.close()
  })
})

test('an address of the pages of a base goes to them, whatever is in it', async () => {
  const { app, close } = await room.copy()
  for (const [path, to] of [
    ['a_1/p_2', 'a_1/p_2'],
    ['a_1', 'a_1'],
    ['a%2F%2Fevil.example/a%20page', 'a%2F%2Fevil.example/a%20page'],
  ]) {
    const response = await app.request(`/app/${path}`)
    expect([response.status, response.headers.get('Location')]).toEqual([302, `/#app/${to}`])
  }
  await close()
})
test('an agent without a key is asked for one, and a page on another site may not ask', async () => {
  const { app, close } = await room.copy()
  const ask = (headers: Record<string, string>) => app.request('/mcp', { method: 'POST', headers, body: '{}' })
  const response = await ask({ 'Content-Type': 'application/json' })
  expect(response.status).toBe(401)
  expect(response.headers.get('WWW-Authenticate')).toContain('Bearer')
  expect((await ask({ Origin: 'https://evil.example' })).status).toBe(403)
  await close()
})
test('a deleted base is gone for everybody, and only an owner brings it back', async () => {
  const { stock } = room,
    here = await room.copy(),
    base = `/api/bases/${stock.base}`
  expect((await here.page(here.who, 'DELETE', base)).status).toBe(200)
  expect((await here.page(here.who, 'GET', base)).status).toBe(404)
  expect(await here.tool(here.agent, 'read_base', { base: stock.base })).toMatchObject({ isError: true })
  for (const who of [here.colleague, here.stranger])
    expect((await here.page(who, 'POST', `${base}/bring-back`)).status).toBe(404)
  expect((await here.page(undefined, 'POST', `${base}/bring-back`)).status).toBe(401)
  expect((await here.page(here.who, 'POST', `${base}/bring-back`)).status).toBe(200)
  expect((await here.page(here.who, 'GET', base)).status).toBe(200)
  await here.close()
})
test('only somebody with the base hears it live', async () => {
  const { stock } = room,
    here = await room.copy(),
    live = `/api/bases/${stock.base}/live?after=${stock.revision}`
  expect((await here.page(undefined, 'GET', live)).status).toBe(401)
  for (const [who, expected] of [
    [here.stranger, '"kind":"closed"'],
    [here.colleague, '"kind":"closed"'],
    [(await here.as('viewer')).who, '"title":"Tea shop","role":"viewer"'],
  ] as const) {
    const reader = (await here.page(who, 'GET', live)).body?.getReader()
    const { value } = (await reader?.read()) ?? {}
    expect(new TextDecoder().decode(value)).toContain(expected)
    await reader?.cancel()
  }
  await here.close()
})

test('an organization neither sees nor changes what belongs to another, by any tool or address', async () => {
  const { stock } = room,
    here = await room.copy(),
    { who, agent } = await here.as('stranger')
  const own: string = (await here.call(agent, 'create_base', { title: 'Elsewhere' })).base
  await here.call(agent, 'edit_base', {
    ...{ base: own, revision: 0, says: 'Set up' },
    edits: [{ edit: 'addTable', id: 't_teas', name: 'Teas', fields: [{ id: 'f_name', name: 'Name', kind: 'text' }] }],
  })
  const rows = async () =>
      Object.values(await here.contents()).flatMap((rows) =>
        (JSON.parse(String(rows)) as object[]).map((row) => JSON.stringify(row)),
      ),
    before = await rows()
  let answers = '',
    asked = ''
  // Everything is asked about the base of the others, and about their own with the IDs of the others.
  for (const base of [stock.base, own]) {
    const as = { ...stock, base, shelf: base === own ? own : stock.shelf }
    for (const { name } of actions) {
      const input =
        name === 'edit_outcome'
          ? { base, operationKey: 'first' }
          : tried[name as Exclude<ActionName, 'edit_outcome'>].input(as)
      asked += JSON.stringify(input)
      answers += JSON.stringify(await here.tool(agent, name, input))
    }
    for (const [route, { least, at, query, sends }] of Object.entries(examples)) {
      // What is open to everybody is open to them too.
      if (least === 'open') continue
      asked += JSON.stringify([at?.(as), query?.(as), sends?.(as)])
      answers += (await ask(here, route, who, as)).text
    }
  }
  const theirs = [
    'Tea shop',
    'Shelf',
    'Cupboard',
    'Assam',
    'Dust',
    'Order more',
    'note.txt',
    'Ben',
    stock.shelf,
    stock.token,
  ]
  // What they sent themselves says nothing.
  const told = theirs.filter((text) => !asked.includes(text))
  expect(told.length).toBeGreaterThan(5)
  expect(told.filter((text) => answers.includes(text))).toEqual([])
  const after = await rows()
  expect(before.filter((row) => !row.includes(own) && !after.includes(row))).toEqual([])
  const made = after.filter((row) => !before.includes(row))
  expect(made.length).toBeGreaterThan(5)
  expect(made.filter((row) => [stock.base, stock.shelf].some((base) => JSON.parse(row).base === base))).toEqual([])
  await here.close()
})
