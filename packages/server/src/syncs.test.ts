import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { inOrder, type RawEdit, recordsOf } from '@agent-tables/engine'
import { keeping, stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { describe, expect, test, vi } from 'vitest'
import { hour, minute, type Said, type Server, said, second, setUp } from './share-setup.ts'
import { closing } from './test-server.ts'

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
    (stored(Schema.Array(said))((await server.ok('GET', `/api/bases/${base}/syncs`)).syncs)[0] ?? {}) as Partial<Said>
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
    await server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|', 'Bob|9|'])
    await server.edit(server.sales, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] })
    await server.clock.pass(10 * second)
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
    await server.clock.pass(minute)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|19|'])
    expect((await server.read(base)).revision).toBe(revision + 1)
    await server.edit(server.sales, {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Secret: 'new' } }],
    })
    await server.clock.pass(5 * hour)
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
    await server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7||Call her', 'Bob|8||'])
  })
  test('can keep records that are gone from the source', async () => {
    const server = await setUp()
    const { base, table } = await report(server, { keeps: true })
    await server.edit(server.sales, deal('r_ada', 1))
    await server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    await server.ok('PATCH', `/api/bases/${base}/syncs/${table}`, { keeps: false })
    expect(await server.rows(base, 'Deals')).toEqual([])
    expect(await status(server, base)).toMatchObject({ keeps: false, problem: null })
  })
  test('stops with a clear problem when its maker can no longer open the source', async () => {
    const server = await setUp()
    await server.invite('ben', 'viewer')
    const base = await server.make('Of Ben', 'ben')
    await server.invite('ann', 'editor', base, 'ben')
    const asked = { name: 'Deals', view: { base: server.sales, table: 'People', view: 'Big deals' } }
    await server.ok('POST', `/api/bases/${base}/syncs`, asked, 'ben')
    await server.invite('ben', null)
    await server.edit(server.sales, deal('r_ada', 7))
    await server.clock.pass(10 * second)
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
    await server.clock.pass(10 * second)
    expect(await rowsOf()).toEqual(['Ada|5'])
    const { syncs } = await server.ok('GET', `/api/bases/${base}/syncs`, undefined, 'ben')
    expect(stored(Schema.Array(said))(syncs)[0]?.problem).toBe('ben no longer sees all of the base this is filled from')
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
    expect(stored(Schema.Array(said))(syncs)).toEqual([
      expect.objectContaining({ table, from: 'elsewhere', problem: null }),
    ])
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
    expect(stored(Schema.Array(said))(late.syncs)[0]?.problem).toBe('This could not be updated. An owner can see why')
  })
  test('keeps the rule of a field that goes away at the source and comes back', async () => {
    const server = await setUp(),
      { base } = await report(server)
    await server.invite('eve', 'editor', base)
    await server.edit(base, { edit: 'setAccess', table: 'Deals', fields: { Deal: { see: 'owner' } } })
    const hide = (hidden: readonly string[]) =>
      server.edit(server.sales, { edit: 'changeView', table: 'People', view: 'Big deals', hidden })
    const eves = async () => {
      await server.clock.pass(10 * second)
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
    await server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toMatch(/view this is filled from is deleted/)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5|'])
    await server.ok('POST', `/api/bases/${server.sales}/undo`, {
      changeId: 'undo-change-1',
      session: 'session-1',
      undoes: gone,
    })
    await server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toBeNull()
    await server.ok('DELETE', `/api/bases/${server.sales}`)
    await server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toMatch(/can no longer open/)
    await server.ok('POST', `/api/bases/${server.sales}/bring-back`, {})
    await server.clock.pass(10 * second)
    expect((await status(server, base)).problem).toBeNull()
  })
  test('a slow update leaves the source as easy to change as before', async () => {
    const server = await setUp()
    const { base } = await report(server)
    // Each look at the clock is this much later, so an update seems to take a while.
    let now = 0
    const slow = vi.spyOn(performance, 'now').mockImplementation(() => (now += 333.333))
    await server.edit(server.sales, deal('r_ada', 6))
    await server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|6|'])
    slow.mockRestore()
    await server.edit(server.sales, deal('r_ada', 7))
    await server.clock.pass(minute)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7|'])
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
    await server.clock.pass(10 * second)
    await server.edit(base, { edit: 'changeField', table: 'Deals', field: 'More', formula: '{Total} + 1' })
    for (let round = 0; round < 20; round++) {
      await server.clock.pass(10 * minute)
      await server.read(base)
    }
    const { revision } = await server.read(base)
    await server.clock.pass(10 * minute)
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
    await server.clock.pass(10 * second)
    await server.ok('POST', `/api/bases/${base}/undo`, {
      changeId: 'undo-change-1',
      session: 'session-1',
      undoes: mine,
    })
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7|'])
    // An earlier version is brought up to date again by itself.
    await server.ok('POST', `/api/bases/${base}/restore`, { changeId: 'back-change-1', session: 'session-1', revision })
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|5||'])
    await server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|7||'])
    const gone = await server.edit(base, { edit: 'deleteTable', table: 'Deals' })
    await server.edit(server.sales, deal('r_ada', 8))
    await server.clock.pass(hour)
    await server.ok('POST', `/api/bases/${base}/undo`, {
      changeId: 'undo-change-2',
      session: 'session-1',
      undoes: gone,
    })
    await server.clock.pass(10 * second)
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
    await server.clock.pass(2 * hour)
    expect(await server.rows(base, 'Deals')).toEqual(['Ada|8||'])
    expect(await status(server, base)).toEqual({})
  })
  /** Lets answers of AI arrive while time goes by. */
  const passSlowly = async (server: Server, seconds: number) => {
    for (let count = 0; count < seconds; count++) {
      await server.clock.pass(second)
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
    await server.clock.pass(10 * second)
    expect(await server.rows(base, 'Deals')).toContain('r_more0|11|')
    expect(await inbox()).toMatchObject({ unread: 1, items: [{ who: ['Sync'], fields: ['Deal'], more: 39 }] })
  })
  test('goes on after the server was stopped', async () => {
    const server = await setUp()
    const { base } = await report(server)
    await server.edit(server.sales, deal('r_bob', 9))
    await server.restart()
    await server.clock.pass(10 * second)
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
    await server.clock.pass(10 * minute)
    expect(site.asked()).toBe(1)
    await server.clock.pass(6 * minute)
    await expect.poll(() => server.rows(base, 'Stock')).toEqual(['B2|Broad bean|5|Mine', 'C3|Corn|1|'])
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
    const headers = {
      Cookie: server.cookieOf('ann'),
      'X-File-Name': 'photo.txt',
      'Content-Type': 'application/octet-stream',
    }
    const sent = await server.raw('POST', `/api/bases/${server.sales}/files`, headers, 'A photo')
    const { file } = stored(Schema.Struct({ file: keeping({ id: Schema.String }) }))(await sent.json())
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
