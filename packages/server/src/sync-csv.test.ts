import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { recordsOf } from '@agent-tables/engine'
import { describe, expect, test } from 'vitest'
import { minute, setUp } from './share-setup.testing.ts'
import { status } from './syncs.testing.ts'
import { closing } from './test-server.ts'

describe('a table that is synced with a CSV address', () => {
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
})
