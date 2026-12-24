import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Base, fieldsOf, inOrder, type RawEdit, recordsOf } from '@agent-tables/engine'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import type { Clock } from './clock.ts'
import { type Ai, createTables, type MapTiles, mayBeFramed } from './index.ts'

const origin = 'http://localhost:4500',
  second = 1_000,
  minute = 60 * second,
  hour = 60 * minute
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close()
})
/** Time that stands still until a test moves it. */
class TestClock implements Clock {
  #now = Date.parse('2026-01-05T10:00:00Z')
  readonly #waiting = new Set<{ readonly at: number; readonly wake: () => void }>()
  readonly now = () => this.#now
  readonly after = (milliseconds: number, wake: () => void) => {
    const one = { at: this.#now + milliseconds, wake }
    this.#waiting.add(one)
    return () => void this.#waiting.delete(one)
  }
  pass(milliseconds: number): void {
    const end = this.#now + milliseconds
    for (;;) {
      const [next] = [...this.#waiting].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)
      if (next === undefined) break
      this.#waiting.delete(next)
      this.#now = Math.max(this.#now, next.at)
      next.wake()
    }
    this.#now = end
  }
}
const said = z.looseObject({ message: z.string().optional() })
type Said = z.output<typeof said>

/** A server that can be started again on the same file. Ann has a base with people in it. */
async function setUp({
  sendTo = [],
  ai,
  maps,
  proxies = 0,
}: {
  readonly sendTo?: readonly string[]
  readonly ai?: Ai
  readonly maps?: MapTiles
  readonly proxies?: number
} = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
  const clock = new TestClock(),
    open = (secret = 'a secret for tests') =>
      createTables({ database: join(folder, 'test.db'), origin, sendTo, ai, maps, proxies, clock, secret })
  let tables = open(),
    turn = 0
  closing.push(() => tables.close())
  const cookies: Record<string, string> = {}
  const raw = (method: string, path: string, headers: Record<string, string> = {}, body?: BodyInit) =>
    tables.app.request(path, {
      method,
      headers: { Origin: origin, ...headers },
      ...(body === undefined ? {} : { body }),
    })
  const send = async (method: string, path: string, body?: unknown, who = 'ann') => {
    const response = await raw(
      method,
      path,
      { Cookie: cookies[who] ?? '', 'Content-Type': 'application/json' },
      body === undefined ? undefined : JSON.stringify(body),
    )
    cookies[who] = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookies[who] ?? ''
    return { status: response.status, body: said.parse(await response.json()) }
  }
  /** The answer, or a failed test with the reason. */
  const ok = async (method: string, path: string, body?: unknown, who = 'ann'): Promise<Said> => {
    const reply = await send(method, path, body, who)
    if (reply.status !== 200) throw new Error(`${reply.status} ${reply.body.message}`)
    return reply.body
  }
  const signUp = (name: string, invite?: string) =>
    ok('POST', '/api/sign-up', { name, email: `${name}@example.com`, password: 'long enough 1', invite }, name)
  await signUp('ann')
  const make = async (title: string, who = 'ann') => String((await ok('POST', '/api/bases', { title }, who)).id)
  const change = async (base: string, edits: readonly RawEdit[], who = 'ann') => {
    const { revision } = await ok('GET', `/api/bases/${base}`, undefined, who)
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: 'session-1', says: 'Test', edits }
    return send('POST', `/api/bases/${base}/changes`, sent, who)
  }
  const edit = async (base: string, ...edits: readonly RawEdit[]) => {
    const { status, body } = await change(base, edits)
    if (status !== 200) throw new Error(body.message ?? '')
    return z.object({ change: z.looseObject({ id: z.string() }) }).parse(body).change.id
  }
  const read = async (base: string, who = 'ann') =>
    (await ok('GET', `/api/bases/${base}`, undefined, who)) as unknown as { base: Base; revision: number }
  const sales = await make('Sales')
  await edit(
    sales,
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_deal', name: 'Deal', kind: 'number' },
        { id: 'f_secret', name: 'Secret', kind: 'text' },
        { id: 'f_photo', name: 'Photo', kind: 'files' },
        { id: 'f_scan', name: 'Scan', kind: 'files' },
      ],
    },
    {
      edit: 'addRecords',
      table: 'People',
      records: [
        { id: 'r_ada', values: { Name: 'Ada', Deal: 5, Secret: 'hush' } },
        { id: 'r_bob', values: { Name: 'Bob', Deal: 1, Secret: 'quiet' } },
      ],
    },
    {
      edit: 'addView',
      id: 'v_big',
      table: 'People',
      name: 'Big deals',
      kind: 'grid',
      filter: { rules: [{ field: 'Deal', test: 'more', value: 2 }] },
      hidden: ['Secret', 'Scan'],
    },
  )
  return {
    clock,
    raw,
    send,
    ok,
    make,
    change,
    edit,
    read,
    sales,
    /** The records of a table as text, in order. */
    rows: async (base: string, table: string) => {
      const found = Object.values((await read(base)).base.tables).find(({ name }) => name === table)
      if (found === undefined) return undefined
      return recordsOf(found).map((row) =>
        fieldsOf(found)
          .map(({ id }) => row.values[id] ?? '')
          .join('|'),
      )
    },
    restart: (secret?: string) => {
      tables.close()
      tables = open(secret)
    },
    invite: async (name: string, role: string, base = sales) => {
      const { invite } = await ok('POST', `/api/bases/${base}/members`, { email: `${name}@example.com`, role })
      if (invite === undefined) return
      await signUp(name, new URL(String(invite)).searchParams.get('invite') ?? '')
    },
    /** What an agent gets that acts for this person. */
    agent: async (who = 'ann', edits = true) => {
      const { key } = await ok('POST', '/api/keys', { name: 'Claude', edits }, who)
      return async (method: string, path: string, body?: unknown) => {
        const response = await raw(
          method,
          `/v1${path}`,
          { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body === undefined ? undefined : JSON.stringify(body),
        )
        return { status: response.status, body: said.parse(await response.json()) }
      }
    },
  }
}
type Server = Awaited<ReturnType<typeof setUp>>

describe('a link to a view', () => {
  const tokenIn = (link: Said) => /#view\/(.+)$/.exec(String(link.address))?.[1] ?? 'none'
  const share = async (server: Server, settings: object = {}) => {
    const link = await server.ok('POST', `/api/bases/${server.sales}/links`, {
      table: 'People',
      view: 'Big deals',
      ...settings,
    })
    return { id: String(link.id), link, token: tokenIn(link) }
  }
  /** What somebody without an account gets. */
  const visit = async (server: Server, token: string, headers: Record<string, string> = {}, more = '') => {
    const response = await server.raw('GET', `/api/views/${token}${more}`, headers)
    return { status: response.status, headers: response.headers, text: await response.text() }
  }
  const links = async (server: Server) => (await server.ok('GET', `/api/bases/${server.sales}/links`)).links as Said[]

  test('shows what the view shows to people without an account, and nothing else', async () => {
    const server = await setUp()
    await server.edit(server.sales, { edit: 'addTable', name: 'Payroll', fields: [{ name: 'Wage', kind: 'number' }] })
    const { token, link } = await share(server)
    expect(link.address).toMatch(/^http:\/\/localhost:4500\/#view\/.{40,}$/)
    expect(link.embed).toBe(`http://localhost:4500/embed/#view/${token}`)
    const { status, text, headers } = await visit(server, token)
    expect(status).toBe(200)
    expect(text).toMatch(/Ada/)
    expect(text).not.toMatch(/Bob|hush|quiet|Secret|Scan|Payroll|Sales|ann/i)
    expect(headers.get('Cache-Control')).toBe('private, no-cache')
    expect((await visit(server, 'wrong')).text).toMatch(/does not work/)
  })
  test('follows changes, and says when nothing changed', async () => {
    const server = await setUp()
    const { token } = await share(server),
      first = await visit(server, token),
      known = { 'If-None-Match': first.headers.get('ETag') ?? '' }
    expect((await visit(server, token, known)).status).toBe(304)
    // What the view does not show changes nothing for visitors.
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Secret: 'more' } }],
    })
    expect((await visit(server, token, known)).status).toBe(304)
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_bob', values: { Deal: 9 } }],
    })
    const next = await visit(server, token, known)
    expect(next.status).toBe(200)
    expect(next.text).toMatch(/Bob/)
  })
  test('can want a password, and limits guessing', async () => {
    const server = await setUp()
    const { token, id } = await share(server, { password: 'open sesame', csv: true })
    const open = async (password: string) => {
      const response = await server.raw(
        'POST',
        `/api/views/${token}/open`,
        { 'Content-Type': 'application/json' },
        JSON.stringify({ password }),
      )
      return { status: response.status, body: said.parse(await response.json()) }
    }
    const locked = await visit(server, token)
    expect(locked.text).toBe('{"locked":true}')
    expect((await visit(server, token, {}, '/csv')).status).toBe(403)
    expect((await visit(server, token, { 'X-View-Pass': '9999999999999.x' })).text).toBe('{"locked":true}')
    expect(await open('open sesam')).toMatchObject({ status: 403, body: { message: 'The password is wrong' } })
    const pass = { 'X-View-Pass': String((await open('open sesame')).body.pass) }
    expect((await visit(server, token, pass)).text).toMatch(/Ada/)
    expect((await visit(server, token, {}, `/csv?pass=${pass['X-View-Pass']}`)).text).toMatch(/Ada/)
    // The pass goes on after a restart, and ends after a while or with a new password.
    server.restart()
    expect((await visit(server, token, pass)).text).toMatch(/Ada/)
    server.clock.pass(13 * hour)
    expect((await visit(server, token, pass)).text).toBe('{"locked":true}')
    const later = { 'X-View-Pass': String((await open('open sesame')).body.pass) }
    await server.ok('PATCH', `/api/bases/${server.sales}/links/${id}`, { password: 'another one' })
    expect((await visit(server, token, later)).text).toBe('{"locked":true}')
    expect((await links(server))[0]).toMatchObject({ hasPassword: true })
    expect(JSON.stringify(await links(server))).not.toMatch(/scrypt|another one/)
    // Sent at once, so that all of them are on their way before the first is counted wrong.
    const tries = await Promise.all(Array.from({ length: 14 }, (_, at) => open(`guess number ${at}`)))
    expect(tries.filter(({ status }) => status === 429).length).toBeGreaterThanOrEqual(4)
    expect((await open('another one')).status).toBe(429)
    server.clock.pass(16 * minute)
    expect((await open('another one')).status).toBe(200)
  }, 20_000)
  test('counts the tries of each visitor apart', async () => {
    const server = await setUp({ proxies: 1 })
    const { token } = await share(server, { password: 'open sesame' })
    const attempt = async (from: string, password: string) =>
      (
        await server.raw(
          'POST',
          `/api/views/${token}/open`,
          { 'Content-Type': 'application/json', 'X-Forwarded-For': from },
          JSON.stringify({ password }),
        )
      ).status
    for (let count = 0; count < 10; count++) expect(await attempt('192.0.2.1', 'a guess')).toBe(403)
    expect(await attempt('192.0.2.1', 'open sesame')).toBe(429)
    // What a visitor says about earlier proxies does not make them somebody else.
    expect(await attempt('198.51.100.9, 192.0.2.1', 'open sesame')).toBe(429)
    expect(await attempt('192.0.2.2', 'open sesame')).toBe(200)
  })
  test('uses the map pictures of the server, and shows a saved plan without its name', async () => {
    const maps = { tiles: 'https://tile.example.com/{z}/{x}/{y}.png', credit: 'Example Maps' },
      server = await setUp({ maps }),
      { token } = await share(server)
    expect(JSON.parse((await visit(server, token)).text).maps).toEqual(maps)
    const plain = await setUp()
    expect((await visit(plain, (await share(plain)).token)).text).not.toMatch(/maps/)
    await server.edit(
      server.sales,
      { edit: 'addField', table: 'People', field: { name: 'Day', kind: 'date' } },
      { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Day: '2026-01-05' } }] },
      { edit: 'addView', table: 'People', name: 'Plan', kind: 'gantt', start: 'Day', hidden: ['Secret', 'Scan'] },
      { edit: 'addBaseline', table: 'People', view: 'Plan', name: 'Before the layoffs' },
    )
    const plan = Object.values((await server.read(server.sales)).base.tables['t_people']?.baselines ?? {})[0]
    await server.edit(server.sales, { edit: 'changeView', table: 'People', view: 'Plan', baseline: plan?.id ?? '' })
    const { text } = await visit(server, (await share(server, { view: 'Plan' })).token)
    expect(text).toMatch(/"days":{"r_ada":\["2026-01-05","2026-01-05"\]}/)
    expect(text).not.toMatch(/layoffs/)
  })
  test('stops when it ends, is removed or gets a new address', async () => {
    const server = await setUp()
    const soon = await share(server, { ends: '2026-01-05T11:00:00Z' }),
      removed = await share(server),
      renewed = await share(server)
    expect((await visit(server, soon.token)).status).toBe(200)
    server.clock.pass(hour)
    const ended = await visit(server, soon.token)
    expect(ended.status).toBe(404)
    expect((await links(server)).find(({ id }) => id === soon.id)).toMatchObject({ problem: 'This link has ended' })
    await server.ok('DELETE', `/api/bases/${server.sales}/links/${removed.id}`)
    // Nobody learns which of the reasons it is.
    expect((await visit(server, removed.token)).text).toBe(ended.text)
    const next = tokenIn(
      await server.ok('PATCH', `/api/bases/${server.sales}/links/${renewed.id}`, { newAddress: true }),
    )
    expect(next).not.toBe(renewed.token)
    expect((await visit(server, renewed.token)).status).toBe(404)
    expect((await visit(server, next)).status).toBe(200)
    const past = await server.send('POST', `/api/bases/${server.sales}/links`, {
      table: 'People',
      view: 'Big deals',
      ends: '2026-01-05T09:00:00Z',
    })
    expect(past.status).toBe(400)
  })
  test('stops with its view, table or base, and not before', async () => {
    const server = await setUp(),
      status = async (token: string) => (await visit(server, token)).status
    const { token } = await share(server)
    const view = await server.edit(server.sales, { edit: 'deleteView', table: 'People', view: 'Big deals' })
    expect(await status(token)).toBe(404)
    expect((await links(server))[0]?.problem).toMatch(/view is deleted/)
    await server.ok('POST', `/api/bases/${server.sales}/undo`, {
      changeId: 'undo-change-1',
      session: 'session-1',
      undoes: view,
    })
    expect(await status(token)).toBe(200)
    await server.edit(server.sales, { edit: 'deleteTable', table: 'People' })
    expect(await status(token)).toBe(404)
    const other = await setUp(),
      mine = await share(other)
    await other.ok('DELETE', `/api/bases/${other.sales}`)
    expect((await visit(other, mine.token)).status).toBe(404)
  })
  test('can be copied again, also after a restart, though the database does not have it', async () => {
    const server = await setUp()
    const { token, link } = await share(server)
    server.restart()
    expect((await links(server))[0]?.address).toBe(link.address)
    server.restart('another secret, as if the first was lost')
    expect((await visit(server, token)).status).toBe(200)
    const [lost] = await links(server)
    expect(lost).not.toHaveProperty('address')
    expect(lost?.problem).toMatch(/new address/)
  })
  test('gives files that the view shows, and no others', async () => {
    const server = await setUp()
    const cookie = async () => {
      const reply = await server.raw(
        'POST',
        '/api/sign-in',
        { 'Content-Type': 'application/json' },
        JSON.stringify({ email: 'ann@example.com', password: 'long enough 1' }),
      )
      return reply.headers.get('Set-Cookie')?.split(';')[0] ?? ''
    }
    const signedIn = await cookie()
    const upload = async (name: string) => {
      const reply = await server.raw(
        'POST',
        `/api/bases/${server.sales}/files`,
        { Cookie: signedIn, 'X-File-Name': name, 'Content-Type': 'application/octet-stream' },
        `The content of ${name}`,
      )
      return z.object({ file: z.looseObject({ id: z.string() }) }).parse(await reply.json()).file
    }
    const [photo, scan, other] = [await upload('photo.txt'), await upload('scan.txt'), await upload('other.txt')]
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: [
        { id: 'r_ada', values: { Photo: [photo], Scan: [scan] } },
        { id: 'r_bob', values: { Photo: [other] } },
      ],
    })
    const { token } = await share(server)
    const shown = await visit(server, token, {}, `/files/${photo.id}`)
    expect(shown).toMatchObject({ status: 200, text: 'The content of photo.txt' })
    for (const { id } of [scan, other]) expect((await visit(server, token, {}, `/files/${id}`)).status).toBe(404)
    const locked = await share(server, { password: 'open sesame' })
    expect((await visit(server, locked.token, {}, `/files/${photo.id}`)).status).toBe(403)
  })
  test('lets visitors download only if that was chosen', async () => {
    const server = await setUp()
    const no = await share(server),
      yes = await share(server, { csv: true })
    expect((await visit(server, no.token, {}, '/csv')).status).toBe(403)
    const csv = await visit(server, yes.token, {}, '/csv')
    expect(csv.text.replace('\uFEFF', '').trim().split('\r\n')).toEqual(['Name,Deal,Photo', 'Ada,5,'])
    expect(csv.headers.get('Content-Disposition')).toMatch(/^attachment/)
  })
  test('of a chart has the fields it is drawn from, also hidden ones, and nothing else of the base', async () => {
    const server = await setUp(),
      path = `/api/bases/${server.sales}/links`
    await server.edit(
      server.sales,
      {
        edit: 'addView',
        table: 'People',
        name: 'Total',
        kind: 'chart',
        hidden: ['Deal', 'Secret'],
        chart: { kind: 'bars', by: 'Deal', measure: { how: 'count' } },
      },
      {
        edit: 'addDashboard',
        name: 'Board of the boss',
        widgets: [{ title: 'Quiet total', kind: 'number', table: 'People', measure: { how: 'count' } }],
      },
      { edit: 'setApp', name: 'Sales desk', color: 'teal', opens: true },
    )
    const asked = { table: 'People', view: 'Total' },
      made = await server.ok('POST', path, asked),
      { text } = await visit(server, tokenIn(made)),
      { base } = JSON.parse(text) as { base: Base }
    expect(Object.values(base.tables).flatMap((table) => fieldsOf(table).map(({ name }) => name))).toEqual(['Deal'])
    expect(base.dashboards).toEqual({})
    expect(text).not.toMatch(/Ada|Bob|Secret|hush|Photo|Board of the boss|Quiet total|Sales desk|teal/)
    // There are no records to download.
    expect((await visit(server, tokenIn(made), {}, '/csv')).status).toBe(403)
    expect((await server.send('POST', path, { ...asked, csv: true })).body.message).toMatch(/cannot be downloaded/)
    expect((await server.send('PATCH', `${path}/${made.id}`, { csv: true })).body.message).toMatch(
      /cannot be downloaded/,
    )
    expect((await server.send('PATCH', `${path}/${made.id}`, { csv: false })).status).toBe(200)
  })
  test('is for editors to make, see and remove', async () => {
    const server = await setUp()
    await server.invite('vic', 'commenter')
    await server.invite('eve', 'editor')
    const { id } = await share(server),
      path = `/api/bases/${server.sales}/links`,
      asked = { table: 'People', view: 'Big deals' }
    for (const [method, at, body] of [
      ['GET', path, undefined],
      ['POST', path, asked],
      ['PATCH', `${path}/${id}`, { csv: true }],
      ['DELETE', `${path}/${id}`, undefined],
    ] as const)
      expect((await server.send(method, at, body, 'vic')).status).toBe(403)
    // A view that is only somebody else's stays theirs.
    await server.edit(server.sales, { edit: 'addView', table: 'People', name: 'Mine', kind: 'grid', personal: true })
    expect((await server.send('POST', path, { table: 'People', view: 'Mine' }, 'eve')).body.message).toMatch(
      /There is no view "Mine"/,
    )
    expect((await server.send('POST', path, asked, 'eve')).status).toBe(200)
    // A link of one base cannot be reached through another.
    const other = await server.make('Other')
    expect((await server.send('DELETE', `/api/bases/${other}/links/${id}`)).status).toBe(404)
  })
  test('stops when whoever made it no longer sees all of the base, until somebody who does takes it over', async () => {
    const server = await setUp()
    await server.invite('eve', 'editor')
    const path = `/api/bases/${server.sales}/links`,
      link = await server.ok('POST', path, { table: 'People', view: 'Big deals' }, 'eve'),
      token = tokenIn(link),
      own = await share(server)
    expect((await visit(server, token)).status).toBe(200)
    await server.edit(server.sales, { edit: 'setAccess', table: 'People', fields: { Secret: { see: 'owner' } } })
    // The same answer as for a wrong address, though what is hidden is not in the view.
    expect((await visit(server, token)).text).toBe((await visit(server, 'wrong')).text)
    expect((await visit(server, token, {}, '/csv')).status).toBe(404)
    expect((await visit(server, own.token)).status).toBe(200)
    for (const [method, at, body] of [
      ['GET', path, undefined],
      ['POST', path, { table: 'People', view: 'Big deals' }],
      ['PATCH', `${path}/${link.id}`, { newAddress: true }],
      ['DELETE', `${path}/${link.id}`, undefined],
    ] as const) {
      const refused = await server.send(method, at, body, 'eve')
      expect(refused.status).toBe(403)
      expect(refused.body.message).toMatch(/Not all of this base is open to you/)
    }
    // Two that were made in the same moment come in any order.
    const makers = async () =>
      Object.fromEntries((await links(server)).map(({ id, madeBy, problem }) => [id, `${madeBy} ${problem ?? 'fine'}`]))
    expect(await makers()).toEqual({
      [String(link.id)]: expect.stringMatching(/^eve .*has stopped, because eve does not see all of this base/),
      [own.id]: 'ann fine',
    })
    // It is Ann's from now on.
    await server.ok('PATCH', `${path}/${link.id}`, { csv: true })
    expect((await visit(server, token)).status).toBe(200)
    expect(await makers()).toEqual({ [String(link.id)]: 'ann fine', [own.id]: 'ann fine' })
  })
  test('of somebody who has left goes on only while nothing is hidden from anybody', async () => {
    const server = await setUp()
    await server.invite('eve', 'editor')
    const path = `/api/bases/${server.sales}`,
      token = tokenIn(await server.ok('POST', `${path}/links`, { table: 'People', view: 'Big deals' }, 'eve')),
      { people } = (await server.ok('GET', `${path}/people`)) as unknown as { people: { id: string; name: string }[] }
    await server.ok('DELETE', `${path}/members/${people.find(({ name }) => name === 'eve')?.id}`)
    expect((await visit(server, token)).status).toBe(200)
    await server.edit(server.sales, { edit: 'setAccess', table: 'People', fields: { Secret: { see: 'editor' } } })
    expect((await visit(server, token)).status).toBe(404)
  })
  test('agents can make, list, change and remove links, if they may edit', async () => {
    const server = await setUp(),
      agent = await server.agent(),
      path = `/bases/${server.sales}/links`
    const made = await agent('POST', path, { table: 'People', view: 'Big deals', csv: true })
    expect(made.body).toMatchObject({ name: 'People: Big deals', csv: true, hasPassword: false })
    expect((await visit(server, tokenIn(made.body))).status).toBe(200)
    expect((await agent('GET', path)).body.links).toHaveLength(1)
    expect((await agent('POST', `${path}/${made.body.id}`, { newAddress: true })).body.address).not.toBe(
      made.body.address,
    )
    expect((await agent('POST', `${path}/${made.body.id}/remove`, {})).body).toEqual({ removed: made.body.id })
    const looker = await server.agent('ann', false)
    expect((await looker('POST', path, { table: 'People', view: 'Big deals' })).status).toBe(403)
  })
  test('may be shown inside other sites, and the rest of the app may not', async () => {
    const server = await setUp()
    expect(
      ['/embed', '/embed/', '/form/a_1/m_1', '/', '/embedded', '/embed/x', '/form/a_1', '/api/me', '/x/embed/'].filter(
        mayBeFramed,
      ),
    ).toEqual(['/embed', '/embed/', '/form/a_1/m_1'])
    expect((await server.raw('GET', '/embed/')).headers.get('X-Frame-Options')).toBeNull()
    expect((await server.raw('GET', '/api/me')).headers.get('X-Frame-Options')).toBe('DENY')
  })
})

describe('a synced table', () => {
  /** Ann's base for reports, with a table that is filled from the big deals. */
  const report = async (server: Server, settings: object = {}) => {
    const base = await server.make('Reports')
    const { table } = await server.ok('POST', `/api/bases/${base}/syncs`, {
      name: 'Deals',
      view: { base: server.sales, table: 'People', view: 'Big deals' },
      ...settings,
    })
    return { base, table: String(table) }
  }
  const status = async (server: Server, base: string) =>
    (z.array(said).parse((await server.ok('GET', `/api/bases/${base}/syncs`)).syncs)[0] ?? {}) as Partial<Said>
  const deal = (record: string, amount: number): RawEdit => ({
    edit: 'setValues',
    table: 'People',
    records: [{ id: record, values: { Deal: amount } }],
  })

  test('is filled from a view of another base and follows it within seconds', async () => {
    const server = await setUp()
    const { base } = await report(server)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    expect(JSON.stringify((await server.read(base)).base)).not.toMatch(/hush|quiet|Bob|Secret/)
    await server.edit(server.sales, deal('r_bob', 9))
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|', 'Bob|9|'])
    await server.edit(server.sales, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] })
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Bob|9|'])
    expect(await status(server, base)).toMatchObject({
      from: 'Sales: People, Big deals',
      problem: null,
      setUpBy: 'ann',
      kind: 'view',
    })
    // What a sync takes away is not in the trash, because it could not come back from there.
    expect((await server.ok('GET', `/api/bases/${base}/trash`)).count).toBe(0)
  })
  test('gets the records and shown fields of a chart view, as from a grid', async () => {
    const server = await setUp()
    await server.edit(server.sales, {
      edit: 'addView',
      table: 'People',
      name: 'Total',
      kind: 'chart',
      filter: { rules: [{ field: 'Deal', test: 'more', value: 2 }] },
      hidden: ['Secret', 'Scan'],
      chart: { kind: 'bars', by: 'Secret', measure: { how: 'count' } },
    })
    const { base } = await report(server, { view: { base: server.sales, table: 'People', view: 'Total' } })
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    expect(JSON.stringify((await server.read(base)).base)).not.toMatch(/hush|quiet|Bob|Secret|"chart"/)
  })
  test('makes one update of many changes, and no change when nothing differs', async () => {
    const server = await setUp()
    const { base } = await report(server),
      { revision } = await server.read(base)
    for (let amount = 10; amount < 20; amount++) await server.edit(server.sales, deal('r_ada', amount))
    server.clock.pass(minute)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|19|'])
    expect((await server.read(base)).revision).toBe(revision + 1)
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Secret: 'new' } }],
    })
    server.clock.pass(5 * hour)
    expect((await server.read(base)).revision).toBe(revision + 1)
  })
  test('refuses edits to what the source fills, and keeps what is written beside it', async () => {
    const server = await setUp()
    const { base } = await report(server),
      agent = await server.agent()
    const set = (values: object): RawEdit => ({
      edit: 'setValues',
      table: 'Deals',
      records: [{ id: 'r_ada', values }],
    })
    const refused = async (edit: RawEdit) => (await server.change(base, [edit])).body.message
    expect(await refused(set({ Name: 'Eve' }))).toMatch(/filled from Sales: People, Big deals/)
    expect(await refused({ edit: 'addRecords', table: 'Deals', records: [{ values: {} }] })).toMatch(/filled from/)
    expect(await refused({ edit: 'changeField', table: 'Deals', field: 'Deal', kind: 'text' })).toMatch(/filled from/)
    const { revision } = await server.read(base)
    const asked = { changeId: 'agent-change-1', revision, says: 'Test', edits: [set({ Name: 'Eve' })] }
    const byAgent = await agent('POST', `/bases/${base}/edits`, asked)
    expect(byAgent.status).not.toBe(200)
    expect(byAgent.body.message).toMatch(/filled from/)
    await server.edit(base, { edit: 'addField', table: 'Deals', field: { name: 'Note', kind: 'text' } })
    await server.edit(base, set({ Note: 'Call her' }))
    await server.edit(server.sales, deal('r_ada', 7), deal('r_bob', 8))
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7||Call her', 'Bob|8||'])
  })
  test('can keep records that are gone from the source', async () => {
    const server = await setUp()
    const { base, table } = await report(server, { keeps: true })
    await server.edit(server.sales, deal('r_ada', 1))
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    await server.ok('PATCH', `/api/bases/${base}/syncs/${table}`, { keeps: false })
    expect(await server.rows(base, 'Deals')).toEqual([])
    expect(await status(server, base)).toMatchObject({ keeps: false, problem: null })
  })
  test('stops with a clear problem when its maker can no longer open the source', async () => {
    const server = await setUp()
    await server.invite('ben', 'viewer')
    const base = await server.make('Of Ben', 'ben')
    await server.ok('POST', `/api/bases/${base}/members`, { email: 'ann@example.com', role: 'editor' }, 'ben')
    const asked = { name: 'Deals', view: { base: server.sales, table: 'People', view: 'Big deals' } }
    await server.ok('POST', `/api/bases/${base}/syncs`, asked, 'ben')
    const { people = [] } = (await server.ok('GET', `/api/bases/${server.sales}/people`)) as unknown as {
      people: { id: string; name: string }[]
    }
    await server.ok('DELETE', `/api/bases/${server.sales}/members/${people.find(({ name }) => name === 'ben')?.id}`)
    await server.edit(server.sales, deal('r_ada', 7))
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    expect((await status(server, base)).problem).toBe('ben can no longer open the base this is filled from')
    // Nobody can fill a table from a base they cannot open, and it does not say that there is one.
    const again = await server.send('POST', `/api/bases/${base}/syncs`, asked, 'ben')
    expect(again.status).toBe(404)
    // Somebody who can open it can take over.
    await server.ok('PATCH', `/api/bases/${base}/syncs/Deals`, { view: asked.view })
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7|'])
    expect(await status(server, base)).toMatchObject({ problem: null, setUpBy: 'ann' })
  })
  test('stops when its maker no longer sees all of the source, and cannot be made then', async () => {
    const server = await setUp()
    await server.invite('ben', 'viewer')
    const base = await server.make('Of Ben', 'ben'),
      asked = { name: 'Deals', view: { base: server.sales, table: 'People', view: 'Big deals' } },
      rowsOf = async () =>
        Object.values(Object.values((await server.read(base, 'ben')).base.tables)[0]?.records ?? {}).map(({ values }) =>
          Object.values(values).join('|'),
        )
    await server.ok('POST', `/api/bases/${base}/syncs`, asked, 'ben')
    expect(await rowsOf()).toEqual(['Ada|5'])
    await server.edit(
      server.sales,
      { edit: 'setAccess', table: 'People', fields: { Secret: { see: 'owner' } } },
      deal('r_ada', 8),
    )
    server.clock.pass(10 * second)
    expect(await rowsOf()).toEqual(['Ada|5'])
    const { syncs } = await server.ok('GET', `/api/bases/${base}/syncs`, undefined, 'ben')
    expect(z.array(said).parse(syncs)[0]?.problem).toBe('ben no longer sees all of the base this is filled from')
    const again = await server.send('POST', `/api/bases/${base}/syncs`, { ...asked, name: 'Again' }, 'ben')
    expect(again.status).toBe(403)
    expect(again.body.message).toMatch(/you cannot pass on what is in it/)
    const from = `/api/bases/${base}/syncs/from?base=${server.sales}`
    expect((await server.send('GET', from, undefined, 'ben')).status).toBe(403)
    // The same by hand and for an agent.
    expect((await server.send('POST', `/api/bases/${base}/syncs/Deals/update`, undefined, 'ben')).status).not.toBe(200)
    expect(await rowsOf()).toEqual(['Ada|5'])
    await server.edit(server.sales, {
      edit: 'setAccess',
      table: 'People',
      fields: { Secret: { see: 'viewer' } },
    })
    await server.ok('POST', `/api/bases/${base}/syncs/Deals/update`, undefined, 'ben')
    expect(await rowsOf()).toEqual(['Ada|8'])
  })
  test('shows people who see a part of the base neither its source nor why it failed, and stays read-only', async () => {
    const server = await setUp(),
      { base, table } = await report(server)
    await server.edit(
      base,
      { edit: 'addField', table: 'Deals', field: { id: 'f_own', name: 'Own', kind: 'text' } },
      { edit: 'setAccess', table: 'Deals', fields: { Deal: { see: 'owner' } } },
    )
    await server.invite('eve', 'editor', base)
    const path = `/api/bases/${base}`,
      seen = await server.read(base, 'eve'),
      { syncs } = await server.ok('GET', `${path}/syncs`, undefined, 'eve')
    expect(seen.base.tables[table]?.source).toEqual({ kind: 'view', name: 'elsewhere' })
    expect(z.array(said).parse(syncs)).toEqual([expect.objectContaining({ table, from: 'elsewhere', problem: null })])
    expect(JSON.stringify([seen, syncs])).not.toMatch(/Sales|Big deals|ann"/)
    for (const [method, at, body] of [
      ['POST', `${path}/syncs`, { name: 'X', view: { base: server.sales, table: 'People', view: 'Big deals' } }],
      ['PATCH', `${path}/syncs/Deals`, { keeps: true }],
      ['POST', `${path}/syncs/Deals/update`, undefined],
    ] as const)
      expect((await server.send(method, at, body, 'eve')).status).toBe(403)
    // What the source fills is nobody's to write, and what stands beside it is.
    const [record = ''] = Object.keys(seen.base.tables[table]?.records ?? {}),
      name = Object.values(seen.base.tables[table]?.fields ?? {}).find((field) => field.name === 'Name')?.id ?? '',
      set = (values: object): RawEdit => ({ edit: 'setValues', table, records: [{ id: record, values }] })
    expect((await server.change(base, [set({ [name]: 'Eve' })], 'eve')).status).not.toBe(200)
    expect((await server.change(base, [set({ Own: 'Mine' })], 'eve')).status).toBe(200)
    // A failure names the source for owners only.
    await server.ok('DELETE', `/api/bases/${server.sales}`)
    await server.send('POST', `${path}/syncs/Deals/update`)
    expect((await status(server, base)).problem).toMatch(/ann can no longer open/)
    const late = await server.ok('GET', `${path}/syncs`, undefined, 'eve')
    expect(z.array(said).parse(late.syncs)[0]?.problem).toBe('This could not be updated. An owner can see why')
  })
  test('keeps the rule of a field that goes away at the source and comes back', async () => {
    const server = await setUp(),
      { base } = await report(server)
    await server.invite('eve', 'editor', base)
    await server.edit(base, { edit: 'setAccess', table: 'Deals', fields: { Deal: { see: 'owner' } } })
    const hide = (hidden: readonly string[]) =>
      server.edit(server.sales, { edit: 'changeView', table: 'People', view: 'Big deals', hidden })
    const eves = async () => {
      server.clock.pass(10 * second)
      const { base: seen } = await server.read(base, 'eve')
      return Object.values(seen.tables).flatMap(({ fields, records }) => [
        ...Object.values(fields).map(({ name }) => name),
        ...Object.values(records).flatMap(({ values }) => Object.values(values)),
      ])
    }
    expect(await eves()).toEqual(['Name', 'Photo', 'Ada'])
    await hide(['Secret', 'Scan', 'Deal'])
    expect(await eves()).toEqual(['Name', 'Photo', 'Ada'])
    await hide(['Secret', 'Scan'])
    expect(await eves()).toEqual(['Name', 'Photo', 'Ada'])
    expect(await server.rows(base, 'Deals')).toHaveLength(1)
  })
  test('waits while its view or base is deleted, and goes on when that is back', async () => {
    const server = await setUp()
    const { base } = await report(server)
    const gone = await server.edit(server.sales, { edit: 'deleteView', table: 'People', view: 'Big deals' })
    server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toMatch(/view this is filled from is deleted/)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    await server.ok('POST', `/api/bases/${server.sales}/undo`, {
      changeId: 'undo-change-1',
      session: 'session-1',
      undoes: gone,
    })
    server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toBeNull()
    await server.ok('DELETE', `/api/bases/${server.sales}`)
    server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toMatch(/can no longer open/)
    await server.ok('POST', `/api/bases/${server.sales}/bring-back`, {})
    server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toBeNull()
  })
  test('does not run round in a circle forever', async () => {
    const server = await setUp()
    const { base } = await report(server)
    // Each round makes the number larger, so without an end this would never stop.
    await server.edit(base, {
      edit: 'addField',
      table: 'Deals',
      field: { name: 'More', kind: 'formula', formula: '{Deal} + 1' },
    })
    const view = Object.values((await server.read(base)).base.tables)[0]
    await server.ok('POST', `/api/bases/${server.sales}/syncs`, {
      name: 'Back',
      view: { base, table: 'Deals', view: inOrder(view?.views ?? {})[0]?.id },
    })
    await server.edit(
      server.sales,
      { edit: 'addField', table: 'Back', field: { name: 'Person', kind: 'link', table: 'People' } },
      { edit: 'setValues', table: 'Back', records: [{ id: 'r_ada', values: { Person: ['r_ada'] } }] },
      {
        edit: 'addField',
        table: 'People',
        field: { name: 'Round', kind: 'rollup', link: 'Back', field: 'More', how: 'sum' },
      },
    )
    await server.edit(server.sales, {
      edit: 'addField',
      table: 'People',
      field: { name: 'Total', kind: 'formula', formula: '{Round} + 1' },
    })
    // The view gives what came back, plus one.
    server.clock.pass(10 * second)
    await server.edit(base, { edit: 'changeField', table: 'Deals', field: 'More', formula: '{Total} + 1' })
    server.clock.pass(10 * minute)
    const { revision } = await server.read(base)
    server.clock.pass(10 * minute)
    expect((await server.read(base)).revision).toBe(revision)
    expect(revision).toBeLessThan(30)
    const problems = [await status(server, base), await status(server, server.sales)].map(({ problem }) => problem)
    expect(problems.join()).toMatch(/round in a circle/)
    expect(
      (
        await server.send('POST', `/api/bases/${base}/syncs`, {
          name: 'Itself',
          view: { base, table: 'Deals', view: 'All' },
        })
      ).status,
    ).toBe(400)
  })
  test('comes through undo, a deleted table and an earlier version', async () => {
    const server = await setUp()
    const { base } = await report(server)
    const mine = await server.edit(base, {
      edit: 'addField',
      table: 'Deals',
      field: { name: 'Note', kind: 'text' },
    })
    const { revision } = await server.read(base)
    await server.edit(server.sales, deal('r_ada', 7))
    server.clock.pass(10 * second)
    await server.ok('POST', `/api/bases/${base}/undo`, {
      changeId: 'undo-change-1',
      session: 'session-1',
      undoes: mine,
    })
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7|'])
    // An earlier version is brought up to date again by itself.
    await server.ok('POST', `/api/bases/${base}/restore`, { changeId: 'back-change-1', session: 'session-1', revision })
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5||'])
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7||'])
    const gone = await server.edit(base, { edit: 'deleteTable', table: 'Deals' })
    await server.edit(server.sales, deal('r_ada', 8))
    server.clock.pass(hour)
    await server.ok('POST', `/api/bases/${base}/undo`, {
      changeId: 'undo-change-2',
      session: 'session-1',
      undoes: gone,
    })
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|8||'])
    // Cut off, it stays as it is and can be edited.
    const stopped = await server.edit(base, { edit: 'stopSync', table: 'Deals' })
    await server.ok('POST', `/api/bases/${base}/undo`, {
      changeId: 'undo-change-3',
      session: 'session-1',
      undoes: stopped,
    })
    expect(await status(server, base)).toMatchObject({ tableName: 'Deals' })
    await server.edit(base, { edit: 'stopSync', table: 'Deals' })
    await server.edit(server.sales, deal('r_ada', 9))
    server.clock.pass(2 * hour)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|8||'])
    expect(await status(server, base)).toEqual({})
  })
  /** Lets answers of AI arrive while time goes by. */
  const passSlowly = async (server: Server, seconds: number) => {
    for (let count = 0; count < seconds; count++) {
      server.clock.pass(second)
      await new Promise<void>((done) => setImmediate(() => setImmediate(done)))
    }
  }
  const sumUp = (prompt: string) => ({
    edit: 'addField' as const,
    table: 'Deals',
    field: { id: 'f_note', name: 'Note', kind: 'text' as const, ai: { prompt, when: 'changed' as const } },
  })
  test('has AI write its own fields when what comes changes, and never what comes', async () => {
    const asks: string[] = []
    const server = await setUp({
      ai: async (ask) => {
        asks.push(JSON.stringify(ask))
        return { json: { value: `Note ${asks.length}` } }
      },
    })
    const { base } = await report(server)
    await server.edit(base, sumUp('Judge {Deal}'))
    await server.edit(server.sales, deal('r_ada', 7))
    await passSlowly(server, 20)
    expect(asks).toHaveLength(1)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7||Note 1'])
    // A record that is new there is one as well.
    await server.edit(server.sales, deal('r_bob', 9))
    await passSlowly(server, 20)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7||Note 1', 'Bob|9||Note 2'])
    const { status, body } = await server.change(base, [
      { edit: 'changeField', table: 'Deals', field: 'Deal', ai: { prompt: 'Guess from {Name}', when: 'changed' } },
    ])
    expect([status, body.message]).toEqual([403, expect.stringMatching(/filled from .* Change the field Deal there/)])
    const run = await server.send('POST', `/api/bases/${base}/ai`, {
      table: 'Deals',
      field: 'Deal',
      records: ['r_ada'],
    })
    expect(run.body.message).toMatch(/not an AI field/)
  })
  test('does not go round for ever by way of AI', async () => {
    let asked = 0
    const server = await setUp({ ai: async () => ({ json: { value: `Note ${++asked}` } }) }),
      { base } = await report(server)
    const view = Object.values((await server.read(base)).base.tables)[0]
    await server.edit(base, { ...sumUp('Judge {Name}') })
    await server.ok('POST', `/api/bases/${server.sales}/syncs`, {
      name: 'Back',
      view: { base, table: 'Deals', view: inOrder(view?.views ?? {})[0]?.id },
    })
    // The name that the first base sends is what AI last made of it.
    await server.edit(
      server.sales,
      { edit: 'addField', table: 'Back', field: { name: 'Person', kind: 'link', table: 'People' } },
      { edit: 'setValues', table: 'Back', records: [{ id: 'r_ada', values: { Person: ['r_ada'] } }] },
      {
        edit: 'addField',
        table: 'People',
        field: { name: 'Heard', kind: 'rollup', link: 'Back', field: 'Note', how: 'joined' },
      },
    )
    await passSlowly(server, 20)
    await server.edit(base, {
      edit: 'changeField',
      table: 'Deals',
      field: 'Note',
      ai: { prompt: 'Judge {Name} {Heard}', when: 'changed' },
    })
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Name: 'Ada B' } }],
    })
    await passSlowly(server, 600)
    const before = asked
    expect(before).toBeGreaterThan(0)
    await passSlowly(server, 600)
    expect(asked).toBe(before)
    expect(before).toBeLessThan(10)
    const problems = [await status(server, base), await status(server, server.sales)].map(({ problem }) => problem)
    expect(problems.join()).toMatch(/round in a circle/)
  })
  test('tells who watches its records in a few lines, however many come', async () => {
    const server = await setUp()
    const many = Array.from({ length: 40 }, (_, at) => `r_more${at}`)
    await server.edit(server.sales, {
      edit: 'addRecords',
      table: 'People',
      records: many.map((id) => ({ id, values: { Name: id, Deal: 10 } })),
    })
    const { base } = await report(server)
    for (const record of many) await server.ok('POST', `/api/bases/${base}/watch`, { table: 'Deals', record, on: true })
    const inbox = async () => (await server.ok('GET', '/api/inbox')) as unknown as { unread: number }
    expect((await inbox()).unread).toBe(0)
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: many.map((id) => ({ id, values: { Deal: 11 } })),
    })
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toContain('r_more0|11|')
    expect(await inbox()).toMatchObject({ unread: 1, items: [{ who: ['Sync'], fields: ['Deal'], more: 39 }] })
  })
  test('goes on after the server was stopped', async () => {
    const server = await setUp()
    const { base } = await report(server)
    await server.edit(server.sales, deal('r_bob', 9))
    server.restart()
    server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|', 'Bob|9|'])
  })
  test('is for editors to add, and others can see how it goes', async () => {
    const server = await setUp()
    const { base } = await report(server)
    await server.invite('vic', 'viewer', base)
    expect((await server.send('GET', `/api/bases/${base}/syncs`, undefined, 'vic')).status).toBe(200)
    expect((await server.send('POST', `/api/bases/${base}/syncs/Deals/update`, undefined, 'vic')).status).toBe(403)
    const csv = { name: 'X', csv: { url: 'https://example.com/a.csv' } }
    expect((await server.send('POST', `/api/bases/${base}/syncs`, csv, 'vic')).status).toBe(403)
    // The bases to choose from are those that this person can open.
    expect((await server.ok('GET', `/api/bases/${base}/syncs/from`)).bases).toEqual([
      { id: server.sales, title: 'Sales' },
    ])
    expect((await server.ok('GET', `/api/bases/${base}/syncs/from`, undefined, 'vic')).bases).toEqual([])
    expect(
      (await server.send('GET', `/api/bases/${base}/syncs/from?base=${server.sales}`, undefined, 'vic')).status,
    ).toBe(404)
  })
  test('agents can add one, read how it goes, change it and update it', async () => {
    const server = await setUp(),
      agent = await server.agent(),
      base = await server.make('Reports')
    const view = { base: server.sales, table: 'People', view: 'Big deals' }
    const made = await agent('POST', `/bases/${base}/syncs`, { name: 'Deals', view })
    expect(made).toMatchObject({ status: 200, body: { records: 1 } })
    await server.edit(server.sales, deal('r_bob', 9))
    expect((await agent('POST', `/bases/${base}/syncs/Deals/update`, {})).status).toBe(200)
    expect(await server.rows(base, 'Deals')).toHaveLength(2)
    expect((await agent('GET', `/bases/${base}/syncs`)).body.syncs).toMatchObject([
      { tableName: 'Deals', keeps: false },
    ])
    expect((await agent('POST', `/bases/${base}/syncs/Deals`, { keeps: true })).status).toBe(200)
    const described = await agent('GET', `/bases/${base}`)
    expect(JSON.stringify(described.body)).toMatch(/"filledFrom":\{"kind":"view","name":"Sales: People, Big deals"/)
  })

  /** A server elsewhere that gives CSV. */
  const elsewhere = async () => {
    let answer = (response: ServerResponse): void => {
      response.end('Code,Item,Count\nA1,Apple,3\nB2,Bean,4\n')
    }
    let asked = 0
    const headers: (string | undefined)[] = []
    const site = createServer((request, response) => {
      asked++
      headers.push(request.headers['x-key'] as string | undefined)
      answer(response)
    })
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done))
    closing.push(() => {
      site.closeAllConnections()
      site.close()
    })
    const host = `127.0.0.1:${(site.address() as AddressInfo).port}`
    return {
      host,
      url: `http://${host}/stock.csv?key=private`,
      asked: () => asked,
      headers,
      says: (next: (response: ServerResponse) => void) => {
        answer = next
      },
    }
  }
  test('is filled from a CSV address again and again', async () => {
    const site = await elsewhere(),
      server = await setUp({ sendTo: [site.host] }),
      base = await server.make('Shop')
    const add = { name: 'Stock', csv: { url: site.url, match: 'Code', minutes: 15 } }
    await server.ok('POST', `/api/bases/${base}/secrets`, { host: site.host, name: 'X-Key', value: 'sesame' })
    await server.ok('POST', `/api/bases/${base}/syncs`, add)
    expect(site.headers).toEqual(['sesame'])
    expect(await server.rows(base, 'Stock')).toEqual(['A1|Apple|3', 'B2|Bean|4'])
    await server.edit(base, { edit: 'addField', table: 'Stock', field: { name: 'Note', kind: 'text' } })
    const { base: held } = await server.read(base),
      bean = recordsOf(Object.values(held.tables)[0] as never)[1]?.id
    await server.edit(base, { edit: 'setValues', table: 'Stock', records: [{ id: bean, values: { Note: 'Mine' } }] })
    site.says((response) => void response.end('Code,Item,Count\nB2,Broad bean,5\nC3,Corn,1\n'))
    server.clock.pass(10 * minute)
    expect(site.asked()).toBe(1)
    server.clock.pass(6 * minute)
    await vi.waitFor(async () =>
      expect(await server.rows(base, 'Stock')).toEqual(['B2|Broad bean|5|Mine', 'C3|Corn|1|']),
    )
    // The address may have a key in it. Neither the base nor the list shows it.
    const shown = [(await server.read(base)).base, await server.ok('GET', `/api/bases/${base}/syncs`)]
    expect(JSON.stringify(shown)).not.toMatch(/private|stock\.csv/)
    expect(await status(server, base)).toMatchObject({ from: site.host, minutes: 15, match: 'Code', problem: null })
  })
  test('keeps its records and says why when the CSV address fails', async () => {
    const site = await elsewhere(),
      server = await setUp({ sendTo: [site.host] }),
      base = await server.make('Shop')
    await server.ok('POST', `/api/bases/${base}/syncs`, { name: 'Stock', csv: { url: site.url } })
    const update = async () => (await server.send('POST', `/api/bases/${base}/syncs/Stock/update`)).body.message
    site.says((response) => void response.writeHead(500).end())
    expect(await update()).toMatch(/answered 500/)
    site.says((response) => void response.writeHead(302, { Location: 'http://169.254.169.254/' }).end())
    expect(await update()).toMatch(/somewhere else/)
    site.says((response) => void response.end('<!doctype html><h1>Sign in</h1>'))
    expect(await update()).toMatch(/web page/)
    site.says((response) => {
      const lots = Buffer.alloc(1_000_000, 'x')
      response.on('error', () => undefined)
      for (let part = 0; part < 12; part++) response.write(lots)
      response.end()
    })
    expect(await update()).toMatch(/sent more than 10 MB/)
    expect(await server.rows(base, 'Stock')).toEqual(['A1|Apple|3', 'B2|Bean|4'])
    expect((await status(server, base)).problem).toMatch(/sent more than/)
  })
  test('reads no host that is not in SEND_TO', async () => {
    const site = await elsewhere(),
      server = await setUp(),
      base = await server.make('Shop')
    const add = (url: string) => server.send('POST', `/api/bases/${base}/syncs`, { name: 'Stock', csv: { url } })
    expect(await add(site.url)).toMatchObject({ status: 403, body: { message: expect.stringMatching(/SEND_TO/) } })
    expect((await add('file:///etc/passwd')).status).toBe(400)
    expect(site.asked()).toBe(0)
    expect(await server.rows(base, 'Stock')).toBeUndefined()
  })
  test('brings the files that its view shows', async () => {
    const server = await setUp()
    const reply = await server.raw(
      'POST',
      '/api/sign-in',
      { 'Content-Type': 'application/json' },
      JSON.stringify({ email: 'ann@example.com', password: 'long enough 1' }),
    )
    const headers = {
      Cookie: reply.headers.get('Set-Cookie')?.split(';')[0] ?? '',
      'X-File-Name': 'photo.txt',
      'Content-Type': 'application/octet-stream',
    }
    const sent = await server.raw('POST', `/api/bases/${server.sales}/files`, headers, 'A photo')
    const { file } = z.object({ file: z.looseObject({ id: z.string() }) }).parse(await sent.json())
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Photo: [file] } }],
    })
    const { base } = await report(server)
    const there = await server.raw('GET', `/api/bases/${base}/files/${file.id}`, { Cookie: headers.Cookie })
    expect(await there.text()).toBe('A photo')
  })
})
