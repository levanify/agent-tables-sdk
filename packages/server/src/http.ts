import { AccessError, answerSharing, type People } from '@agent-access/client'
import {
  inboxSettings,
  isRefusal,
  type LiveEvent,
  type Refusal,
  refuse,
  roles,
  sentChange,
  sentUndo,
  sizeText,
} from '@agent-tables/engine'
import { int, list, loosely, text, trimmedText } from '@agent-tables/engine/schema'
import { Schema, SchemaGetter } from 'effect'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { streamSSE } from 'hono/streaming'
import type { AiFields } from './ai.ts'
import { answer, atMost, body, checked, exactBody, nameSent, WrongInput } from './answers.ts'
import { apiFor } from './api.ts'
import { type Bases, trashItems } from './bases.ts'
import { connectionInput } from './connections.ts'
import type { Crowd } from './crowd.ts'
import { csvOf } from './csv.ts'
import { headersFor } from './files.ts'
import { formRoutes } from './form-routes.ts'
import { type Forms, formPassword } from './forms.ts'
import { mayBeFramed } from './framing.ts'
import type { Going } from './going.ts'
import type { Inbox } from './inbox.ts'
import type { Promised, Rooms } from './live.ts'
import type { MapTiles } from './maps.ts'
import { handleMcp } from './mcp.ts'
import { type Actor, type Agent, agentOf, personOf } from './people.ts'
import { statusOf } from './refusals.ts'
import type { Automation as Work } from './services/automation.ts'
import { linkRoutes, visitorRoutes } from './share-routes.ts'
import type { Syncs } from './syncs.ts'
import type { ViewLinks } from './view-links.ts'

export interface Parts {
  readonly people: People
  readonly crowd: Crowd
  readonly bases: Bases
  readonly going: Going
  readonly rooms: Rooms
  readonly automation: Promised<Work['Service']>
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
/** Requests of agents have an `agent`, and those of a page an `actor`. */
export type Env = { Variables: { actor: Actor; agent: Agent } }

const title = trimmedText(200, 1),
  organization = Schema.optional(text(100))
const { undoes: _undoes, ...rest } = sentUndo.fields
const secretHeader = Schema.Struct({
  host: text(300),
  name: text(100),
  value: Schema.NullOr(text(4_000)),
})
const aiAsked = Schema.Struct({ table: Schema.String, field: Schema.String, records: list(Schema.String, 50_000, 1) })
const scripts = Schema.Struct({
  scripts: list(Schema.Struct({ code: text(20_000), input: Schema.Json }), 200),
})
/** A revision in a query, a header or a body, where it can be text. */
const revision = Schema.Unknown.pipe(
  Schema.decodeTo(int.check(Schema.isGreaterThanOrEqualTo(0)), {
    decode: SchemaGetter.transform(Number),
    encode: SchemaGetter.passthrough(),
  }),
)
const revisionIn = (given: unknown) => checked(loosely(revision)(given))

/** Whoever is asked for by a request that only an agent sends. */
const isForAgents = (path: string) => path === '/mcp' || path.startsWith('/v1/')
/** What people without an account reach: forms, shared views, and webhooks with a secret of their own. */
const isOpen = (path: string) => /^\/(api\/(forms|views)\/|v1\/(hooks\/|openapi\.json$))/.test(path)

export function createApp(parts: Parts): Hono<Env> {
  const { people, crowd, bases, going, rooms, automation, inbox, forms, aiFields, mostInFile, maps, origin } = parts
  const app = new Hono<Env>()
  const secure = origin.startsWith('https:')
  const id = (c: Context<Env>) => c.req.param('id') ?? ''

  app.onError((error, c) => {
    if (error instanceof WrongInput) return c.json({ refused: 'invalid', message: error.message }, 400)
    if (error instanceof SyntaxError) return c.json({ refused: 'invalid', message: 'Send JSON' }, 400)
    if (error instanceof AccessError) return c.json({ refused: error.code, message: error.message }, error.status)
    // The address of a webhook has its secret in it, and so has a shared view.
    const path = new URL(c.req.url).pathname.replace(/^(\/v1\/hooks\/[^/]*\/[^/]*\/|\/api\/views\/).*/, '$1...')
    console.error(`${c.req.method} ${path} failed:`, error)
    return c.json({ refused: 'broken', message: 'Something went wrong here. Try again' }, 500)
  })
  app.use((_c, next) => going.watch(next()))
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
  const usual = atMost(12),
    wholeBase = atMost(100)
  app.get('/healthz', (c) => c.text('ok'))
  // An address without a # for the pages of a base, to hand around.
  app.get('/app/:base/:page?', (c) =>
    c.redirect(
      `/#app/${['base', 'page'].flatMap((part) => encodeURIComponent(c.req.param(part) ?? '') || []).join('/')}`,
    ),
  )
  // Pages for signing in and out, and what tells agents how to.
  app.use('/access/*', atMost(0.0625))
  app.use(async (c, next) => {
    const session = c.req.header('Cookie') ?? '',
      reply = await people.handle(c.req.raw)
    if (reply === null) return next()
    if (reply.status === 303 && c.req.path === '/access/signout') rooms.signedOut(session)
    return reply
  })
  app.use('/mcp', async (c, next) => {
    const from = c.req.header('Origin')
    if (from !== undefined && from !== origin)
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Origin not allowed' } }, 403)
    return next()
  })
  app.use('/v1/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    return next()
  })
  // A page on another site can make a browser send the cookie. It cannot make it send our Origin.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('Origin') !== origin)
      return c.json({ refused: 'not_allowed', message: `Open Agent Tables at ${origin}` }, 403)
    c.header('Cache-Control', 'no-store')
    return next()
  })
  /** Who asks, or what to tell them. */
  async function whoAsks(c: Context): Promise<Actor | Response> {
    if (!isForAgents(c.req.path)) {
      const identity = await people.who(c.req.raw)
      return identity === null ? c.json({ refused: 'signed_out', message: 'Sign in first' }, 401) : personOf(identity)
    }
    const agent = await people.agent(c.req.raw)
    if (agent instanceof Response) {
      if (c.req.path === '/mcp') return agent
      const message = 'Say which agent this is: Authorization: Bearer ...'
      return c.json({ refused: 'signed_out', message }, 401, {
        'WWW-Authenticate': agent.headers.get('WWW-Authenticate') ?? 'Bearer',
      })
    }
    return agent.scopes.includes('read')
      ? agentOf(agent)
      : c.json({ refused: 'not_allowed', message: 'This agent may not read bases. Connect it again and let it' }, 403)
  }
  // Before anything of a request is read. Files and what is open to everybody have limits of their own.
  app.use(async (c, next) => {
    const { path, method } = c.req
    if ((!isForAgents(path) && !path.startsWith('/api/')) || path === '/api/me' || isOpen(path)) return next()
    const actor = await whoAsks(c)
    if (actor instanceof Response) return actor
    if (actor.via === 'agent') c.set('agent', actor)
    else c.set('actor', actor)
    if (method === 'GET' || /^\/api\/bases\/[^/]+\/files$/.test(path)) return next()
    return (path === '/api/bases/import' ? wholeBase : usual)(c, next)
  })
  // Whom a base can name is known elsewhere, and what follows cannot wait for it.
  const known = async (c: Context, next: () => Promise<void>) => {
    await crowd.load(c.req.param('id') ?? '')
    return next()
  }
  app.use('/api/bases/:id/*', known)
  app.use('/api/forms/:id/*', known)
  app.all('/mcp', (c) => handleMcp(parts, c.req.raw, c.get('agent')))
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
        no = await automation.opens(base, workflow, given)
      if (no !== undefined) return answer(c, no)
      const text = await c.req.text()
      return answer(
        c,
        await automation.call(
          base,
          workflow,
          checked(loosely(Schema.Json)(text.trim() === '' ? {} : JSON.parse(text))),
        ),
      )
    },
  )
  app.route('/v1', apiFor(parts))
  app.route('/api/views', visitorRoutes(parts))
  app.route('/api/forms', formRoutes(parts))
  app.get('/api/me', async (c) => {
    const identity = await people.who(c.req.raw),
      isKnown = identity !== null
    return c.json({
      person: isKnown ? personOf(identity).person : null,
      organizations: isKnown ? identity.organizations.map(({ id, name }) => ({ id, name })) : [],
      isAlone: people.kind === 'me',
      sendTo: isKnown ? automation.sendTo : [],
      canMail: isKnown && automation.canMail,
      mostInFile,
      ...(maps === undefined ? {} : { maps }),
    })
  })
  app.get('/api/connecting', async (c) => c.json(await people.connecting(c.get('actor').identity)))

  app.get('/api/inbox', async (c) =>
    c.json(await inbox.list(c.get('actor'), { after: revisionIn(c.req.query('after') ?? 0) })),
  )
  app.post('/api/inbox/read', async (c) => {
    const { ids } = await body(c, Schema.Struct({ ids: Schema.optional(list(text(100), 1_000)) }))
    await inbox.read(c.get('actor').person.id, ids)
    return c.json({})
  })
  app.get('/api/inbox/settings', async (c) =>
    c.json({ ...(await inbox.settings(c.get('actor').person.id)), sendsMail: inbox.sendsMail }),
  )
  app.post('/api/inbox/settings', async (c) => {
    await inbox.change(c.get('actor').person.id, await body(c, inboxSettings))
    return c.json({})
  })

  app.get('/api/bases', async (c) =>
    c.json({ bases: await bases.list(c.get('actor')), deleted: await bases.deleted(c.get('actor')) }),
  )
  app.post('/api/bases', async (c) => {
    const asked = await body(c, Schema.Struct({ title, organization }))
    const made = await bases.create(c.get('actor'), asked.title, { organization: asked.organization })
    return answer(c, isRefusal(made) ? made : { id: made })
  })
  app.post('/api/bases/import', async (c) => {
    const made = await bases.createFrom(c.get('actor'), await c.req.json(), {
      organization: checked(loosely(Schema.UndefinedOr(text(100)))(c.req.query('organization'))),
    })
    return answer(c, isRefusal(made) ? made : { id: made })
  })
  app.get('/api/bases/:id', async (c) => {
    const now = await bases.open(c.get('actor'), id(c))
    if (isRefusal(now)) return answer(c, now)
    const { base, ...rest } = now,
      { people: _people, ...saved } = base
    return c.json({ title: await bases.title(id(c)), ...rest, base: saved })
  })
  app.get('/api/bases/:id/people', async (c) => {
    const role = await bases.access(c.get('actor'), id(c))
    return answer(c, isRefusal(role) ? role : { people: await bases.people(id(c)) })
  })
  app.patch('/api/bases/:id', async (c) =>
    answer(c, await bases.rename(c.get('actor'), id(c), (await body(c, Schema.Struct({ title }))).title)),
  )
  app.delete('/api/bases/:id', async (c) => answer(c, await bases.delete(c.get('actor'), id(c))))
  app.post('/api/bases/:id/bring-back', async (c) => answer(c, await bases.bringBack(c.get('actor'), id(c))))
  app.post('/api/bases/:id/duplicate', async (c) => {
    const made = await bases.duplicate(c.get('actor'), id(c), (await body(c, Schema.Struct({ title }))).title)
    return answer(c, isRefusal(made) ? made : { id: made })
  })

  /** For `<agent-share>`. */
  app.on(['GET', 'POST', 'DELETE'], '/api/bases/:id/sharing', async (c) => {
    const sorry = (why: Refusal) => c.json({ error: { code: why.refused, message: why.message } }, statusOf(why)),
      actor = c.get('actor'),
      base = id(c),
      role = await bases.access(actor, base)
    if (isRefusal(role)) return sorry(role)
    const inside = await bases.organization(base)
    if (inside === null)
      return sorry(refuse('not_allowed', 'This base belongs to nobody but you. Copy it into an organization to share'))
    const reply = await answerSharing(people, c.req.raw, actor.identity, {
      ...{ name: await bases.title(base), url: `${origin}/#${base}`, organization: inside, publicly: false },
      roles: role === 'owner' ? roles : [],
      list: () => bases.shares(base),
      put: (share, check) => bases.share(base, share, check),
      remove: (principal, check) => bases.unshare(base, principal, check),
    })
    if (c.req.method !== 'GET') await crowd.load(base)
    return reply
  })

  app.post('/api/bases/:id/changes', async (c) => {
    const change = await bases.edit(c.get('actor'), id(c), await body(c, sentChange))
    return answer(c, isRefusal(change) ? change : { change })
  })
  app.post('/api/bases/:id/undo', async (c) => {
    const change = await bases.undo(c.get('actor'), id(c), await body(c, sentUndo))
    return answer(c, isRefusal(change) ? change : { change })
  })
  app.get('/api/bases/:id/history', async (c) => {
    const before = c.req.query('before'),
      changes = await bases.history(c.get('actor'), id(c), before === undefined ? undefined : revisionIn(before))
    return answer(c, isRefusal(changes) ? changes : { changes })
  })
  app.get('/api/bases/:id/tables/:table/records/:record/history', async (c) => {
    const before = c.req.query('before')
    return answer(
      c,
      await bases.recordHistory(c.get('actor'), id(c), {
        table: c.req.param('table'),
        record: c.req.param('record'),
        before: before === undefined ? undefined : revisionIn(before),
      }),
    )
  })
  app.get('/api/bases/:id/trash', async (c) =>
    answer(c, await bases.trash(c.get('actor'), id(c), revisionIn(c.req.query('after') ?? 0))),
  )
  app.post('/api/bases/:id/trash', async (c) => {
    const sent = Schema.Struct({ ...rest, items: trashItems })
    return answer(c, await bases.bringBackFromTrash(c.get('actor'), id(c), await body(c, sent)))
  })
  app.post('/api/bases/:id/restore', async (c) => {
    const asked = await body(c, Schema.Struct({ revision, changeId: text(100, 8) }))
    const change = await bases.restore(c.get('actor'), id(c), asked.revision, asked.changeId)
    return answer(c, isRefusal(change) ? change : { change })
  })
  app.get('/api/bases/:id/runs', async (c) => {
    const runs = await automation.runs(c.get('actor'), id(c))
    return answer(c, isRefusal(runs) ? runs : { runs })
  })
  app.post('/api/bases/:id/press', async (c) => {
    const asked = await body(c, Schema.Struct({ workflow: Schema.String, records: list(Schema.String, 1_000) }))
    return answer(c, await automation.press(c.get('actor'), id(c), asked.workflow, asked.records))
  })
  app.post('/api/bases/:id/watch', async (c) => {
    const asked = await body(c, Schema.Struct({ table: Schema.String, record: Schema.String, on: Schema.Boolean }))
    return answer(c, await inbox.watch(c.get('actor'), id(c), asked))
  })
  app.get('/api/bases/:id/ai', async (c) => answer(c, await aiFields.state(c.get('actor'), id(c))))
  app.post('/api/bases/:id/ai', async (c) =>
    answer(c, await aiFields.run(c.get('actor'), id(c), await body(c, aiAsked))),
  )
  app.post('/api/bases/:id/ai/cancel', async (c) =>
    answer(
      c,
      await aiFields.cancel(
        c.get('actor'),
        id(c),
        await body(c, Schema.Struct({ ...aiAsked.fields, records: Schema.optional(aiAsked.fields.records) })),
      ),
    ),
  )
  app.post('/api/bases/:id/webhooks', async (c) => {
    const { workflow } = await body(c, Schema.Struct({ workflow: Schema.String }))
    return answer(c, await automation.makeWebhook(c.get('actor'), id(c), workflow, origin))
  })
  app.get('/api/bases/:id/form-passwords', async (c) => {
    const locked = await forms.passwords(c.get('actor'), id(c))
    return answer(c, isRefusal(locked) ? locked : { forms: locked })
  })
  app.post('/api/bases/:id/form-passwords', async (c) => {
    const asked = await body(c, Schema.Struct({ form: Schema.String, password: formPassword }))
    return answer(c, await forms.setPassword(c.get('actor'), id(c), asked.form, asked.password))
  })
  app.get('/api/bases/:id/secrets', async (c) => answer(c, await automation.secrets(c.get('actor'), id(c))))
  app.post('/api/bases/:id/secrets', async (c) => {
    const asked = await body(c, secretHeader)
    return answer(c, await automation.setSecret(c.get('actor'), id(c), asked.host, asked.name, asked.value))
  })
  app.post('/api/bases/:id/connections', async (c) =>
    answer(c, await automation.setConnection(c.get('actor'), id(c), await exactBody(c, connectionInput))),
  )
  app.post('/api/bases/:id/connections/remove', async (c) => {
    const { name } = await body(c, Schema.Struct({ name: Schema.String }))
    return answer(c, await automation.removeConnection(c.get('actor'), id(c), name))
  })
  app.post('/api/bases/:id/scripts', async (c) =>
    answer(c, await automation.runScripts(c.get('actor'), id(c), (await body(c, scripts)).scripts)),
  )
  app.get('/api/bases/:id/change-hooks', async (c) => answer(c, await automation.changeHooks(c.get('actor'), id(c))))
  app.post('/api/bases/:id/change-hooks/remove', async (c) => {
    const { hook } = await body(c, Schema.Struct({ hook: Schema.String }))
    return answer(c, await automation.removeChangeHook(c.get('actor'), id(c), hook))
  })
  app.get('/api/bases/:id/tables/:table/csv', async (c) => {
    const now = await bases.open(c.get('actor'), id(c))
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
      const role = await bases.access(c.get('actor'), id(c), 'commenter')
      return isRefusal(role) ? answer(c, role) : await next()
    },
    bodyLimit({
      maxSize: mostInFile,
      onError: (c) => c.json({ refused: 'too_large', message: `A file takes at most ${sizeText(mostInFile)}` }, 413),
    }),
    async (c) => {
      const file = await bases.addFile(c.get('actor'), id(c), nameSent(c), new Uint8Array(await c.req.arrayBuffer()))
      return answer(c, isRefusal(file) ? file : { file })
    },
  )
  app.get('/api/bases/:id/files/:file', async (c) => {
    const kept = await bases.readFile(c.get('actor'), id(c), c.req.param('file'))
    if (isRefusal(kept)) return answer(c, kept)
    // A record may call the file something else than it was called when it was added.
    const headers = {
        ...headersFor(kept.file, c.req.query('name') ?? kept.file.name, c.req.query('download') !== undefined),
        ETag: `"${kept.hash}"`,
      },
      isKnown = c.req.header('If-None-Match')?.includes(headers.ETag) === true
    return isKnown ? c.body(null, 304, headers) : c.body(await kept.content(), 200, headers)
  })
  app.route('/api/bases/:id', linkRoutes(parts))
  app.get('/api/bases/:id/live', (c) => {
    const actor = c.get('actor'),
      base = id(c),
      who = {
        session: c.req.header('Cookie') ?? '',
        now: async () => {
          const identity = await people.who(c.req.raw)
          return identity === null ? undefined : personOf(identity)
        },
      }
    // A browser that connects again says which change it had last.
    const after = revisionIn(c.req.header('Last-Event-ID') ?? c.req.query('after') ?? 0)
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      const queue: LiveEvent[] = []
      let wake = (): void => undefined
      let leave = (): void => undefined
      stream.onAbort(() => {
        leave()
        wake()
      })
      leave = await rooms.join(who, actor, base, after, (event) => {
        queue.push(event)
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
