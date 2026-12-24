import {
  inboxSettings,
  isRefusal,
  type LiveEvent,
  type Refusal,
  roles,
  sentChange,
  sentUndo,
  sizeText,
} from '@agent-tables/engine'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import type { AiFields } from './ai.ts'
import { apiFor } from './api.ts'
import type { Automation } from './automation.ts'
import { type Bases, trashItems } from './bases.ts'
import { connectionInput } from './connections.ts'
import { csvOf } from './csv.ts'
import { headersFor } from './files.ts'
import { type Door, type Forms, formPassword } from './forms.ts'
import { mayBeFramed } from './framing.ts'
import type { Inbox } from './inbox.ts'
import type { Rooms } from './live.ts'
import type { MapTiles } from './maps.ts'
import { handleMcp } from './mcp.ts'
import type { Actor, People } from './people.ts'
import { statusOf } from './refusals.ts'
import { linkRoutes, visitorRoutes } from './share-routes.ts'
import type { Syncs } from './syncs.ts'
import type { ViewLinks } from './view-links.ts'
import { visitorOf } from './visitors.ts'

export interface Parts {
  readonly people: People
  readonly bases: Bases
  readonly rooms: Rooms
  readonly automation: Automation
  readonly inbox: Inbox
  readonly forms: Forms
  readonly aiFields: AiFields
  readonly links: ViewLinks
  readonly syncs: Syncs
  /** In bytes. */
  readonly mostInFile: number
  /** How many proxies stand in front. */
  readonly proxies: number
  readonly maps?: MapTiles | undefined
  /** The address people open, such as https://tables.example.com. */
  readonly origin: string
}
export type Env = { Variables: { actor: Actor } }

const cookie = 'agent_tables'
const name = z.string().trim().min(1).max(120),
  title = z.string().trim().min(1).max(200),
  email = z.email().max(200),
  password = z.string().min(10, 'Use a password of at least 10 characters').max(200)
const secretHeader = z.object({
  host: z.string().max(300),
  name: z.string().max(100),
  value: z.string().max(4_000).nullable(),
})
const aiAsked = z.object({ table: z.string(), field: z.string(), records: z.array(z.string()).min(1).max(50_000) })
const scripts = z.object({
  scripts: z.array(z.object({ code: z.string().max(20_000), input: z.json() })).max(200),
})
const revision = z.coerce.number().int().nonnegative()

/** Headers hold no letters beyond ASCII, so the name comes percent-encoded. */
function nameSent(text = ''): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export function createApp(parts: Parts): Hono<Env> {
  const { people, bases, rooms, automation, inbox, forms, aiFields, mostInFile, proxies, maps, origin } = parts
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
    // The address of a webhook has its secret in it, and so has a shared view.
    const path = new URL(c.req.url).pathname.replace(/^(\/v1\/hooks\/[^/]*\/[^/]*\/|\/api\/views\/).*/, '$1...')
    console.error(`${c.req.method} ${path} failed:`, error)
    return c.json({ refused: 'broken', message: 'Something went wrong here. Try again' }, 500)
  })
  app.use(
    secureHeaders({
      xFrameOptions: false,
      referrerPolicy: 'same-origin',
      strictTransportSecurity: secure,
      // Scanning a barcode and putting in where somebody is. No page inside of ours may do either.
      permissionsPolicy: { camera: ['self'], geolocation: ['self'], microphone: [] },
    }),
  )
  app.use(async (c, next) => {
    await next()
    if (!mayBeFramed(c.req.path)) c.res.headers.set('X-Frame-Options', 'DENY')
  })
  const most = (megabytes: number) =>
    bodyLimit({
      maxSize: megabytes * 1024 * 1024,
      onError: (c) => c.json({ refused: 'too_large', message: 'Send less at a time' }, 413),
    })
  const stranger = most(0.0625),
    usual = most(12),
    wholeBase = most(100)
  const isKnown = (c: Context): boolean => {
    const key = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1]
    return (
      people.bySession(getCookie(c, cookie) ?? '') !== undefined ||
      (key !== undefined && people.byKey(key) !== undefined)
    )
  }
  // What is sent is kept in memory until it is whole, so somebody unknown gets little room.
  // Files, forms and webhooks have limits of their own, and check who is sending before they read anything.
  app.use((c, next) => {
    if (c.req.method === 'GET' || /^\/(api\/(bases\/[^/]+\/files$|forms\/)|v1\/hooks\/)/.test(c.req.path)) return next()
    return (!isKnown(c) ? stranger : c.req.path === '/api/bases/import' ? wholeBase : usual)(c, next)
  })
  app.get('/healthz', (c) => c.text('ok'))
  app.all('/mcp', (c) => handleMcp(parts, c.req.raw))
  // What sets off a workflow from outside. The secret is in the address, or in a header where the caller can set one.
  app.post(
    '/v1/hooks/:base/:workflow/:secret?',
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) => c.json({ refused: 'too_large', message: 'A webhook takes at most 256 kB' }, 413),
    }),
    async (c) => {
      const { base, workflow, secret } = c.req.param()
      const given = secret ?? /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1] ?? '',
        no = automation.opens(base, workflow, given)
      if (no !== undefined) return answer(c, no)
      const text = await c.req.text()
      return answer(c, automation.call(base, workflow, z.json().parse(text.trim() === '' ? {} : JSON.parse(text))))
    },
  )
  app.route('/v1', apiFor(parts))
  // A page on another site can make a browser send the cookie. It cannot make it send our Origin.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('Origin') !== origin)
      return c.json({ refused: 'not_allowed', message: `Open Agent Tables at ${origin}` }, 403)
    c.header('Cache-Control', 'no-store')
    return next()
  })
  const door = (c: Context): Door => ({
    base: c.req.param('base') ?? '',
    form: c.req.param('form') ?? '',
    pass: c.req.header('X-Form-Pass') ?? '',
  })
  app.route('/api/views', visitorRoutes(parts))
  const visitor = (c: Context) => visitorOf(c, proxies),
    little = most(0.01)
  app.get('/api/forms/:base/:form', (c) => {
    const open = forms.open(door(c))
    return answer(c, isRefusal(open) ? open : { ...open, mostInFile: forms.mostInFile })
  })
  app.post('/api/forms/:base/:form/pass', little, async (c) => {
    const { password } = await body(c, z.object({ password: z.string().max(200) })),
      { base, form } = door(c)
    return answer(c, await forms.unlock(base, form, password, visitor(c)))
  })
  app.post('/api/forms/:base/:form/records', little, async (c) => {
    const { field, search } = await body(c, z.object({ field: z.string(), search: z.string().max(200) }))
    return answer(c, forms.search(door(c), field, search, visitor(c)))
  })
  app.post(
    '/api/forms/:base/:form/files/:field',
    async (c, next) => {
      const said = c.req.header('Content-Length'),
        done = forms.startUpload(
          door(c),
          c.req.param('field'),
          said === undefined ? undefined : Number(said),
          visitor(c),
        )
      if (isRefusal(done)) return answer(c, done)
      try {
        return await next()
      } finally {
        done()
      }
    },
    bodyLimit({
      maxSize: forms.mostInFile,
      onError: (c) =>
        c.json({ refused: 'too_large', message: `A file takes at most ${sizeText(forms.mostInFile)}` }, 413),
    }),
    async (c) => {
      const content = new Uint8Array(await c.req.arrayBuffer()),
        file = forms.addFile(door(c), c.req.param('field'), nameSent(c.req.header('X-File-Name')), content)
      return answer(c, isRefusal(file) ? file : { file })
    },
  )
  app.post(
    '/api/forms/:base/:form',
    async (c, next) => {
      const open = forms.open(door(c))
      return isRefusal(open) ? answer(c, open) : next()
    },
    most(2),
    async (c) => {
      const { answers } = await body(c, z.object({ answers: z.record(z.string(), z.json()) }))
      return answer(c, forms.submit(door(c), answers))
    },
  )
  app.get('/api/me', (c) => {
    const actor = people.bySession(getCookie(c, cookie) ?? '')
    return c.json({
      person: actor?.person ?? null,
      isNew: people.isEmpty,
      sendTo: actor === undefined ? [] : automation.sendTo,
      canMail: actor !== undefined && automation.canMail,
      mostInFile,
      ...(maps === undefined ? {} : { maps }),
    })
  })
  app.post('/api/sign-up', async (c) => {
    const asked = await body(c, z.object({ name, email, password, invite: z.string().optional() }))
    return start(c, await people.signUp(asked, visitor(c)))
  })
  app.post('/api/sign-in', async (c) => {
    const asked = await body(c, z.object({ email, password: z.string().max(200) }))
    return start(c, await people.signIn(asked.email, asked.password, visitor(c)))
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

  app.get('/api/inbox', (c) => {
    const { id } = c.get('actor').person
    return c.json(inbox.list(id, { after: revision.parse(c.req.query('after') ?? 0) }))
  })
  app.post('/api/inbox/read', async (c) => {
    const { ids } = await body(c, z.object({ ids: z.array(z.string().max(100)).max(1_000).optional() }))
    inbox.read(c.get('actor').person.id, ids)
    return c.json({})
  })
  app.get('/api/inbox/settings', (c) =>
    c.json({ ...inbox.settings(c.get('actor').person.id), sendsMail: inbox.sendsMail }),
  )
  app.post('/api/inbox/settings', async (c) => {
    inbox.change(c.get('actor').person.id, await body(c, inboxSettings))
    return c.json({})
  })

  app.get('/api/bases', (c) => c.json({ bases: bases.list(c.get('actor')), deleted: bases.deleted(c.get('actor')) }))
  app.post('/api/bases', async (c) => {
    const made = bases.create(c.get('actor'), (await body(c, z.object({ title }))).title)
    return answer(c, isRefusal(made) ? made : { id: made })
  })
  app.post('/api/bases/import', async (c) => {
    const made = bases.createFrom(c.get('actor'), await c.req.json())
    return answer(c, isRefusal(made) ? made : { id: made })
  })
  app.get('/api/bases/:id', (c) => {
    const now = bases.open(c.get('actor'), id(c))
    if (isRefusal(now)) return answer(c, now)
    const { base, ...rest } = now,
      { people: _people, ...saved } = base
    return c.json({ title: bases.title(id(c)), ...rest, base: saved })
  })
  app.get('/api/bases/:id/people', (c) => {
    const role = bases.access(c.get('actor'), id(c))
    return answer(c, isRefusal(role) ? role : { people: bases.people(id(c)) })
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
    const before = c.req.query('before'),
      changes = bases.history(c.get('actor'), id(c), before === undefined ? undefined : revision.parse(before))
    return answer(c, isRefusal(changes) ? changes : { changes })
  })
  app.get('/api/bases/:id/tables/:table/records/:record/history', (c) => {
    const before = c.req.query('before')
    return answer(
      c,
      bases.recordHistory(c.get('actor'), id(c), {
        table: c.req.param('table'),
        record: c.req.param('record'),
        before: before === undefined ? undefined : revision.parse(before),
      }),
    )
  })
  app.get('/api/bases/:id/trash', (c) =>
    answer(c, bases.trash(c.get('actor'), id(c), revision.parse(c.req.query('after') ?? 0))),
  )
  app.post('/api/bases/:id/trash', async (c) => {
    const sent = sentUndo.omit({ undoes: true }).extend({ items: trashItems })
    return answer(c, bases.bringBackFromTrash(c.get('actor'), id(c), await body(c, sent)))
  })
  app.post('/api/bases/:id/restore', async (c) => {
    const asked = await body(c, z.object({ revision, changeId: z.string().min(8).max(100) }))
    const change = bases.restore(c.get('actor'), id(c), asked.revision, asked.changeId)
    return answer(c, isRefusal(change) ? change : { change })
  })
  app.get('/api/bases/:id/runs', (c) => {
    const runs = automation.runs(c.get('actor'), id(c))
    return answer(c, isRefusal(runs) ? runs : { runs })
  })
  app.post('/api/bases/:id/press', async (c) => {
    const asked = await body(c, z.object({ workflow: z.string(), records: z.array(z.string()).max(1_000) }))
    return answer(c, await automation.press(c.get('actor'), id(c), asked.workflow, asked.records))
  })
  app.post('/api/bases/:id/watch', async (c) => {
    const asked = await body(c, z.object({ table: z.string(), record: z.string(), on: z.boolean() }))
    return answer(c, inbox.watch(c.get('actor'), id(c), asked))
  })
  app.get('/api/bases/:id/ai', (c) => answer(c, aiFields.state(c.get('actor'), id(c))))
  app.post('/api/bases/:id/ai', async (c) => answer(c, aiFields.run(c.get('actor'), id(c), await body(c, aiAsked))))
  app.post('/api/bases/:id/ai/cancel', async (c) =>
    answer(c, aiFields.cancel(c.get('actor'), id(c), await body(c, aiAsked.partial({ records: true })))),
  )
  app.post('/api/bases/:id/webhooks', async (c) => {
    const { workflow } = await body(c, z.object({ workflow: z.string() }))
    return answer(c, automation.makeWebhook(c.get('actor'), id(c), workflow, origin))
  })
  app.get('/api/bases/:id/form-passwords', (c) => {
    const locked = forms.passwords(c.get('actor'), id(c))
    return answer(c, isRefusal(locked) ? locked : { forms: locked })
  })
  app.post('/api/bases/:id/form-passwords', async (c) => {
    const asked = await body(c, z.object({ form: z.string(), password: formPassword }))
    return answer(c, await forms.setPassword(c.get('actor'), id(c), asked.form, asked.password))
  })
  app.get('/api/bases/:id/secrets', (c) => answer(c, automation.secrets(c.get('actor'), id(c))))
  app.post('/api/bases/:id/secrets', async (c) => {
    const asked = await body(c, secretHeader)
    return answer(c, automation.setSecret(c.get('actor'), id(c), asked.host, asked.name, asked.value))
  })
  app.post('/api/bases/:id/connections', async (c) =>
    answer(c, automation.setConnection(c.get('actor'), id(c), await body(c, connectionInput))),
  )
  app.post('/api/bases/:id/connections/remove', async (c) => {
    const { name } = await body(c, z.object({ name: z.string() }))
    return answer(c, automation.removeConnection(c.get('actor'), id(c), name))
  })
  app.post('/api/bases/:id/scripts', async (c) =>
    answer(c, await automation.runScripts(c.get('actor'), id(c), (await body(c, scripts)).scripts)),
  )
  app.get('/api/bases/:id/change-hooks', (c) => answer(c, automation.changeHooks(c.get('actor'), id(c))))
  app.post('/api/bases/:id/change-hooks/remove', async (c) => {
    const { hook } = await body(c, z.object({ hook: z.string() }))
    return answer(c, automation.removeChangeHook(c.get('actor'), id(c), hook))
  })
  app.get('/api/bases/:id/tables/:table/csv', (c) => {
    const now = bases.open(c.get('actor'), id(c))
    if (isRefusal(now)) return answer(c, now)
    const csv = csvOf(now.base, c.req.param('table'), c.req.query('view'))
    if (isRefusal(csv)) return answer(c, csv)
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="table.csv"',
    })
  })
  app.post(
    '/api/bases/:id/files',
    async (c, next) => {
      const role = bases.access(c.get('actor'), id(c), 'commenter')
      return isRefusal(role) ? answer(c, role) : next()
    },
    bodyLimit({
      maxSize: mostInFile,
      onError: (c) => c.json({ refused: 'too_large', message: `A file takes at most ${sizeText(mostInFile)}` }, 413),
    }),
    async (c) => {
      const file = bases.addFile(
        c.get('actor'),
        id(c),
        nameSent(c.req.header('X-File-Name')),
        new Uint8Array(await c.req.arrayBuffer()),
      )
      return answer(c, isRefusal(file) ? file : { file })
    },
  )
  app.get('/api/bases/:id/files/:file', (c) => {
    const kept = bases.readFile(c.get('actor'), id(c), c.req.param('file'))
    if (isRefusal(kept)) return answer(c, kept)
    // A record may call the file something else than it was called when it was added.
    const headers = {
        ...headersFor(kept.file, c.req.query('name') ?? kept.file.name, c.req.query('download') !== undefined),
        ETag: `"${kept.hash}"`,
      },
      isKnown = c.req.header('If-None-Match')?.includes(headers.ETag) === true
    return isKnown ? c.body(null, 304, headers) : c.body(kept.content(), 200, headers)
  })
  app.route('/api/bases/:id', linkRoutes(parts))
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
      let looked = Date.now()
      try {
        while (!stream.aborted && !stream.closed) {
          // Also on a base where something happens all the time.
          if (Date.now() - looked >= 20_000) {
            if (people.bySession(token) === undefined) break
            looked = Date.now()
          }
          const event = queue.shift()
          if (event === undefined) {
            const isQuiet = await new Promise<boolean>((resolve) => {
              const timer = setTimeout(() => resolve(true), 20_000)
              wake = () => {
                clearTimeout(timer)
                resolve(false)
              }
            })
            if (isQuiet) await stream.write(': still here\n\n')
            continue
          }
          await stream.writeSSE({
            data: JSON.stringify(event),
            // After "anew" the page has the base at that revision or later, and hears the rest from here on.
            ...(event.kind === 'changed' ? { id: String(event.change.revision) } : {}),
            ...(event.kind === 'anew' ? { id: String(event.revision) } : {}),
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
