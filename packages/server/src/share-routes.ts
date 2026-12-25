import { isRefusal, type Refusal } from '@agent-tables/engine'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { headersFor } from './files.ts'
import type { Env, Parts } from './http.ts'
import { statusOf } from './refusals.ts'
import { syncAsked, syncChanged } from './syncs.ts'
import { linkSettings } from './view-links.ts'
import { visitorOf } from './visitors.ts'

const answer = (c: Context, result: object | undefined | Refusal) =>
  isRefusal(result)
    ? c.json({ refused: result.refused, message: result.message }, statusOf(result))
    : c.json(result ?? {})
const csvHeaders = {
  'Content-Type': 'text/csv; charset=utf-8',
  'Content-Disposition': 'attachment; filename="view.csv"',
}

/** What a shared view needs, for people without an account. The token in the address is all that lets them in. */
export function visitorRoutes({ links, proxies }: Parts): Hono {
  const app = new Hono()
  // The page sends the pass along, and an address of a file or a download has it in itself.
  const pass = (c: Context) => c.req.header('X-View-Pass') ?? c.req.query('pass') ?? '',
    token = (c: Context) => c.req.param('token') ?? ''
  app.get('/:token', async (c) => {
    const found = await links.read(token(c), pass(c))
    if (isRefusal(found)) return answer(c, found)
    const headers = { ETag: `"${found.print}"`, 'Cache-Control': 'private, no-cache', Vary: 'X-View-Pass' }
    return c.req.header('If-None-Match')?.includes(headers.ETag) === true
      ? c.body(null, 304, headers)
      : c.body(found.text, 200, { ...headers, 'Content-Type': 'application/json' })
  })
  app.post('/:token/open', bodyLimit({ maxSize: 4_096 }), async (c) => {
    const { password } = z.object({ password: z.string().max(200) }).parse(await c.req.json())
    return answer(c, await links.open(token(c), password, visitorOf(c, proxies)))
  })
  app.get('/:token/csv', async (c) => {
    const csv = await links.csv(token(c), pass(c))
    return isRefusal(csv) ? answer(c, csv) : c.body(csv, 200, csvHeaders)
  })
  app.get('/:token/files/:file', async (c) => {
    const kept = await links.file(token(c), pass(c), c.req.param('file'))
    if (isRefusal(kept)) return answer(c, kept)
    const headers = {
      ...headersFor(kept.file, kept.file.name, c.req.query('download') !== undefined),
      ETag: `"${kept.hash}"`,
    }
    return c.req.header('If-None-Match')?.includes(headers.ETag) === true
      ? c.body(null, 304, headers)
      : c.body(kept.content(), 200, headers)
  })
  return app
}

/** The links of a base and its synced tables, for people who are signed in. */
export function linkRoutes({ links, syncs }: Parts): Hono<Env> {
  const app = new Hono<Env>()
  const id = (c: Context) => c.req.param('id') ?? ''
  async function body<T extends z.ZodType>(c: Context, shape: T): Promise<z.output<T>> {
    return shape.parse(await c.req.json())
  }
  app.get('/links', (c) => answer(c, links.list(c.get('actor'), id(c))))
  app.post('/links', async (c) => {
    const asked = await body(c, z.strictObject({ table: z.string(), view: z.string(), ...linkSettings }))
    return answer(c, await links.add(c.get('actor'), id(c), asked))
  })
  app.patch('/links/:link', async (c) => {
    const asked = await body(c, z.strictObject({ ...linkSettings, newAddress: z.boolean().optional() }))
    return answer(c, await links.change(c.get('actor'), id(c), c.req.param('link'), asked))
  })
  app.delete('/links/:link', (c) => answer(c, links.remove(c.get('actor'), id(c), c.req.param('link'))))

  app.get('/syncs', (c) => answer(c, syncs.list(c.get('actor'), id(c))))
  app.get('/syncs/from', (c) => answer(c, syncs.choices(c.get('actor'), id(c), c.req.query('base'))))
  app.post('/syncs', async (c) =>
    answer(c, await syncs.add(c.get('actor'), id(c), await body(c, z.strictObject(syncAsked)))),
  )
  app.patch('/syncs/:table', async (c) =>
    answer(
      c,
      await syncs.change(c.get('actor'), id(c), c.req.param('table'), await body(c, z.strictObject(syncChanged))),
    ),
  )
  app.post('/syncs/:table/update', async (c) =>
    answer(c, await syncs.updateNow(c.get('actor'), id(c), c.req.param('table'))),
  )
  return app
}
