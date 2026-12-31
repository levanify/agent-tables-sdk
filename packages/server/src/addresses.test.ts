/** Addresses that one example cannot show: what they do for who, one after the other. */
import { beforeAll, expect, test } from 'vitest'
import { stockroom } from './stock.ts'

let room: Awaited<ReturnType<typeof stockroom>>
beforeAll(async () => {
  room = await stockroom()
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
