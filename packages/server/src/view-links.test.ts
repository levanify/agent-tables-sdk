import { type Base, fieldsOf } from '@agent-tables/engine'
import { keeping, stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { describe, expect, test } from 'vitest'
import { mayBeFramed } from './index.ts'
import { hour, minute, type Said, type Server, said, setUp } from './share-setup.testing.ts'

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
      return { status: response.status, body: stored(said)(await response.json()) }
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
    await server.restart()
    expect((await visit(server, token, pass)).text).toMatch(/Ada/)
    await server.clock.pass(13 * hour)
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
    await server.clock.pass(16 * minute)
    expect((await open('another one')).status).toBe(200)
  })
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
    const plan = Object.values((await server.read(server.sales)).base.tables.t_people?.baselines ?? {})[0]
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
    await server.clock.pass(hour)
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
    await server.restart()
    expect((await links(server))[0]?.address).toBe(link.address)
    await server.restart('another secret, as if the first was lost')
    expect((await visit(server, token)).status).toBe(200)
    const [lost] = await links(server)
    expect(lost).not.toHaveProperty('address')
    expect(lost?.problem).toMatch(/new address/)
  })
  test('gives files that the view shows, and no others', async () => {
    const server = await setUp()
    const signedIn = server.cookieOf('ann')
    const upload = async (name: string) => {
      const reply = await server.raw(
        'POST',
        `/api/bases/${server.sales}/files`,
        { Cookie: signedIn, 'X-File-Name': name, 'Content-Type': 'application/octet-stream' },
        `The content of ${name}`,
      )
      return stored(Schema.Struct({ file: keeping({ id: Schema.String }) }))(await reply.json()).file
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
      token = tokenIn(await server.ok('POST', `${path}/links`, { table: 'People', view: 'Big deals' }, 'eve'))
    await server.invite('eve', null)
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
