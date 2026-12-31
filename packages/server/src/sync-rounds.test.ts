import { inOrder } from '@agent-tables/engine'
import { describe, expect, test } from 'vitest'
import { minute, type Server, second, setUp } from './share-setup.testing.ts'
import { deal, report, status } from './syncs.testing.ts'

describe('what a synced table sets off', () => {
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
})
