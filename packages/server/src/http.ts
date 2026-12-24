import {
  type Base,
  findRecords,
  isRefusal,
  type LiveEvent,
  type Refusal,
  roles,
  sentChange,
  sentUndo,
  writeCsv,
} from '@agent-tables/engine'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { apiFor } from './api.ts'
import type { Automation } from './automation.ts'
import type { Bases } from './bases.ts'
import type { Rooms } from './live.ts'
import { handleMcp } from './mcp.ts'
import type { Actor, People } from './people.ts'
import { statusOf } from './refusals.ts'

export interface Parts {
  readonly people: People
  readonly bases: Bases
  readonly rooms: Rooms
  readonly automation: Automation
  /** The address people open, such as https://tables.example.com. */
  readonly origin: string
}
type Env = { Variables: { actor: Actor } }

const cookie = 'agent_tables'
const name = z.string().trim().min(1).max(120),
  title = z.string().trim().min(1).max(200),
  email = z.email().max(200),
  password = z.string().min(10, 'Use a password of at least 10 characters').max(200)
const revision = z.coerce.number().int().nonnegative()

export function createApp(parts: Parts): Hono<Env> {
  const { people, bases, rooms, automation, origin } = parts
  const app = new Hono<Env>()
  const secure = origin.startsWith('https:')
  const answer = (c: Context, result: object | undefined | Refusal) =>
    isRefusal(result)
      ? c.json({ refused: result.refused, message: result.message }, statusOf(result))
      : c.json(result ?? {})
  const start = (c: Context, token: string | Refusal) => {
    if (isRefusal(token)) return answer(c, token)
    setCookie(c, cookie, token, { httpOnly: true, sameSite: 'Lax', secure, path: '/', maxAge: 30 * 24 * 60 * 60 })
    return c.json({})
  }
  async function body<T extends z.ZodType>(c: Context, shape: T): Promise<z.output<T>> {
    return shape.parse(await c.req.json())
  }
  const id = (c: Context<Env>) => c.req.param('id') ?? ''

  app.onError((error, c) => {
    if (error instanceof z.ZodError)
      return c.json({ refused: 'invalid', message: error.issues[0]?.message ?? 'Check what you sent' }, 400)
    if (error instanceof SyntaxError) return c.json({ refused: 'invalid', message: 'Send JSON' }, 400)
    console.error(`${c.req.method} ${new URL(c.req.url).pathname} failed:`, error)
    return c.json({ refused: 'broken', message: 'Something went wrong here. Try again' }, 500)
  })
  app.use(
    secureHeaders({
      xFrameOptions: 'DENY',
      referrerPolicy: 'same-origin',
      strictTransportSecurity: secure,
    }),
  )
  app.use(
    bodyLimit({
      maxSize: 12 * 1024 * 1024,
      onError: (c) => c.json({ refused: 'too_large', message: 'Send less at a time' }, 413),
    }),
  )
  app.get('/healthz', (c) => c.text('ok'))
  app.all('/mcp', (c) => handleMcp(parts, c.req.raw))
  app.route('/v1', apiFor(parts))
  // A page on another site can make a browser send the cookie. It cannot make it send our Origin.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('Origin') !== origin)
      return c.json({ refused: 'not_allowed', message: `Open Agent Tables at ${origin}` }, 403)
    c.header('Cache-Control', 'no-store')
    return next()
  })
  app.get('/api/forms/:base/:form', (c) => answer(c, automation.form(c.req.param('base'), c.req.param('form'))))
  app.post('/api/forms/:base/:form', async (c) => {
    const { answers } = await body(c, z.object({ answers: z.record(z.string(), z.json()) }))
    return answer(c, automation.submit(c.req.param('base'), c.req.param('form'), answers))
  })
  app.get('/api/me', (c) => {
    const actor = people.bySession(getCookie(c, cookie) ?? '')
    return c.json({ person: actor?.person ?? null, isNew: people.isEmpty, sendTo: actor === undefined ? [] : automation.sendTo })
  })
  app.post('/api/sign-up', async (c) => {
    const asked = await body(c, z.object({ name, email, password, invite: z.string().optional() }))
    return start(c, await people.signUp(asked.name, asked.email, asked.password, asked.invite))
  })
  app.post('/api/sign-in', async (c) => {
    const asked = await body(c, z.object({ email, password: z.string().max(200) }))
    return start(c, await people.signIn(asked.email, asked.password))
  })

  app.use('/api/*', async (c, next) => {
    const actor = people.bySession(getCookie(c, cookie) ?? '')
    if (actor === undefined) return c.json({ refused: 'signed_out', message: 'Sign in first' }, 401)
    c.set('actor', actor)
    return next()
  })
  app.post('/api/sign-out', (c) => {
    people.signOut(getCookie(c, cookie) ?? '')
    deleteCookie(c, cookie, { path: '/', secure })
    return c.json({})
  })
  app.post('/api/invites/accept', async (c) => {
    const { invite } = await body(c, z.object({ invite: z.string() }))
    const base = people.accept(c.get('actor').person, invite)
    return answer(c, isRefusal(base) ? base : { base })
  })

  app.get('/api/keys', (c) => c.json({ keys: people.keys(c.get('actor').person.id) }))
  app.post('/api/keys', async (c) => {
    const asked = await body(c, z.object({ name, edits: z.boolean() }))
    return c.json({ key: people.addKey(c.get('actor').person.id, asked.name, asked.edits) })
  })
  app.delete('/api/keys/:id', (c) => {
    people.removeKey(c.get('actor').person.id, c.req.param('id'))
    return c.json({})
  })

  app.get('/api/bases', (c) =>
    c.json({ bases: bases.list(c.get('actor')), deleted: bases.deleted(c.get('actor')) }),
  )
  app.post('/api/bases', async (c) => {
    const made = bases.create(c.get('actor'), (await body(c, z.object({ title }))).title)
    return answer(c, isRefusal(made) ? made : { id: made })
  })
  app.get('/api/bases/:id', (c) => {
    const role = bases.access(c.get('actor'), id(c))
    if (isRefusal(role)) return answer(c, role)
    return c.json({ title: bases.title(id(c)), role, ...bases.read(id(c)) })
  })
  app.patch('/api/bases/:id', async (c) =>
    answer(c, bases.rename(c.get('actor'), id(c), (await body(c, z.object({ title }))).title)),
  )
  app.delete('/api/bases/:id', (c) => answer(c, bases.delete(c.get('actor'), id(c))))
  app.post('/api/bases/:id/bring-back', (c) => answer(c, bases.bringBack(c.get('actor'), id(c))))
  app.post('/api/bases/:id/duplicate', async (c) => {
    const made = bases.duplicate(c.get('actor'), id(c), (await body(c, z.object({ title }))).title)
    return answer(c, isRefusal(made) ? made : { id: made })
  })

  app.get('/api/bases/:id/members', (c) => {
    const role = bases.access(c.get('actor'), id(c))
    return answer(c, isRefusal(role) ? role : { members: bases.members(id(c)) })
  })
  app.post('/api/bases/:id/members', async (c) => {
    const asked = await body(c, z.object({ email, role: z.enum(roles) }))
    const may = bases.access(c.get('actor'), id(c), 'owner')
    if (isRefusal(may)) return answer(c, may)
    const person = people.byEmail(asked.email)
    if (person === undefined)
      return c.json({ invite: `${origin}/?invite=${people.invite(asked.email, id(c), asked.role)}` })
    return answer(c, bases.setMember(c.get('actor'), id(c), person.id, asked.role))
  })
  app.delete('/api/bases/:id/members/:person', (c) =>
    answer(c, bases.setMember(c.get('actor'), id(c), c.req.param('person'), undefined)),
  )

  app.post('/api/bases/:id/changes', async (c) => {
    const change = bases.edit(c.get('actor'), id(c), await body(c, sentChange))
    return answer(c, isRefusal(change) ? change : { change })
  })
  app.post('/api/bases/:id/undo', async (c) => {
    const change = bases.undo(c.get('actor'), id(c), await body(c, sentUndo))
    return answer(c, isRefusal(change) ? change : { change })
  })
  app.get('/api/bases/:id/history', (c) => {
    const role = bases.access(c.get('actor'), id(c)),
      before = c.req.query('before')
    if (isRefusal(role)) return answer(c, role)
    return c.json({ changes: bases.history(id(c), before === undefined ? undefined : revision.parse(before)) })
  })
  app.post('/api/bases/:id/restore', async (c) => {
    const asked = await body(c, z.object({ revision, changeId: z.string().min(8).max(100) }))
    const change = bases.restore(c.get('actor'), id(c), asked.revision, asked.changeId)
    return answer(c, isRefusal(change) ? change : { change })
  })
  app.get('/api/bases/:id/runs', (c) => {
    const role = bases.access(c.get('actor'), id(c))
    return answer(c, isRefusal(role) ? role : { runs: automation.runs(id(c)) })
  })
  app.get('/api/bases/:id/tables/:table/csv', (c) => {
    const role = bases.access(c.get('actor'), id(c))
    if (isRefusal(role)) return answer(c, role)
    const { base } = bases.read(id(c))
    const csv = csvOf(base, c.req.param('table'), c.req.query('view'))
    if (isRefusal(csv)) return answer(c, csv)
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="table.csv"',
    })
  })
  app.get('/api/bases/:id/live', (c) => {
    const actor = c.get('actor'),
      base = id(c),
      token = getCookie(c, cookie) ?? ''
    // A browser that connects again says which change it had last.
    const after = revision.parse(c.req.header('Last-Event-ID') ?? c.req.query('after') ?? 0)
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      const queue: LiveEvent[] = []
      let wake = (): void => undefined
      const leave = rooms.join(actor, base, after, (event) => {
        queue.push(event)
        wake()
      })
      stream.onAbort(() => {
        leave()
        wake()
      })
      try {
        while (!stream.aborted && !stream.closed) {
          const event = queue.shift()
          if (event === undefined) {
            const isQuiet = await new Promise<boolean>((resolve) => {
              const timer = setTimeout(() => resolve(true), 20_000)
              wake = () => {
                clearTimeout(timer)
                resolve(false)
              }
            })
            if (!isQuiet) continue
            if (people.bySession(token) === undefined) break
            await stream.write(': still here\n\n')
            continue
          }
          await stream.writeSSE({
            data: JSON.stringify(event),
            ...(event.kind === 'changed' ? { id: String(event.change.revision) } : {}),
          })
          if (event.kind === 'closed') break
        }
      } finally {
        leave()
      }
    })
  })
  app.all('/api/*', (c) => c.json({ refused: 'not_there', message: 'There is nothing at this address' }, 404))
  return app
}

export function csvOf(base: Base, table: string, view: string | undefined): string | Refusal {
  const found = findRecords(base, { table, view })
  return isRefusal(found) ? found : writeCsv(base, found.table, found.rows)
}
