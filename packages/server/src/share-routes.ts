import { isRefusal } from '@agent-tables/engine'
import { text } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { answer, body, exactBody } from './answers.ts'
import { headersFor } from './files.ts'
import type { Env, Parts } from './http.ts'
import { syncAsked, syncChanged } from './sync-input.ts'
import { linkSettings } from './view-links.ts'
import { visitorOf } from './visitors.ts'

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
    const { password } = await body(c, Schema.Struct({ password: text(200) }))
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
      : c.body(await kept.content(), 200, headers)
  })
  return app
}

/** The links of a base and its synced tables, for people who are signed in. */
export function linkRoutes({ links, syncs }: Parts): Hono<Env> {
  const app = new Hono<Env>()
  const id = (c: Context) => c.req.param('id') ?? ''
  app.get('/links', async (c) => answer(c, await links.list(c.get('actor'), id(c))))
  app.post('/links', async (c) => {
    const asked = await exactBody(c, Schema.Struct({ table: Schema.String, view: Schema.String, ...linkSettings }))
    return answer(c, await links.add(c.get('actor'), id(c), asked))
  })
  app.patch('/links/:link', async (c) => {
    const asked = await exactBody(c, Schema.Struct({ ...linkSettings, newAddress: Schema.optional(Schema.Boolean) }))
    return answer(c, await links.change(c.get('actor'), id(c), c.req.param('link'), asked))
  })
  app.delete('/links/:link', async (c) => answer(c, await links.remove(c.get('actor'), id(c), c.req.param('link'))))

  app.get('/syncs', async (c) => answer(c, await syncs.list(c.get('actor'), id(c))))
  app.get('/syncs/from', async (c) => answer(c, await syncs.choices(c.get('actor'), id(c), c.req.query('base'))))
  app.post('/syncs', async (c) =>
    answer(c, await syncs.add(c.get('actor'), id(c), await exactBody(c, Schema.Struct(syncAsked)))),
  )
  app.patch('/syncs/:table', async (c) =>
    answer(
      c,
      await syncs.change(c.get('actor'), id(c), c.req.param('table'), await exactBody(c, Schema.Struct(syncChanged))),
    ),
  )
  app.post('/syncs/:table/update', async (c) =>
    answer(c, await syncs.updateNow(c.get('actor'), id(c), c.req.param('table'))),
  )
  return app
}
