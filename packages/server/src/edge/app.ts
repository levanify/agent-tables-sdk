/**
 * Every address of the server, and what each request passes before it gets to one: the headers, /access, where a page is,
 * who asks, how much they send, and then the route. No other spelling of an address is one.
 */
import { STATUS_CODES } from 'node:http'
import { People } from '@agent-access/client/effect'
import { httpApp, type Route, respond, route, within } from '@agent-kit/product/effect'
import { Effect } from 'effect'
import { outward } from '../actions/action.ts'
import { leave } from '../actions/page/live.ts'
import { refuse } from '../data/refusals.ts'
import { again, answered, bodyOf, held, part, type Question } from './answers.ts'
import * as doors from './doors.ts'
import { mayBeFramed } from './framing.ts'
import { liveRoute } from './live.ts'
import { mcp } from './mcp.ts'
import { hookRoute, meRoute, personRoutes, visitorRoutes } from './page-routes.ts'
import { openApi, programRoutes, tables } from './programs.ts'

const securityHeaders = (origin: string) => ({
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Origin-Agent-Cluster': '?1',
  'Referrer-Policy': 'same-origin',
  ...(origin.startsWith('https:') ? { 'Strict-Transport-Security': 'max-age=15552000; includeSubDomains' } : {}),
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'X-Download-Options': 'noopen',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'X-XSS-Protection': '0',
  // Scanning a barcode and putting in where somebody is. No page inside of ours may do either.
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
})
/** Goes on every answer, also on those of Agent Access, whose headers cannot be changed. */
function secured(response: Response, path: string, all: Readonly<Record<string, string>>): Response {
  const { status, body } = response,
    // Node would send the status without its words.
    statusText = response.statusText || (STATUS_CODES[status] ?? ''),
    headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(all)) headers.set(name, value)
  headers.delete('X-Powered-By')
  if (!mayBeFramed(path)) headers.set('X-Frame-Options', 'DENY')
  return new Response(body, { status, statusText, headers })
}

const healthz = route('GET', '/healthz', () => Effect.succeed(new Response('ok')))
/** An address without a # for the pages of a base, to hand around. */
const appPage = route('GET', '/app/:base/:page?', (ask) => {
  const place = [part(ask, 'base'), part(ask, 'page')].filter((one) => one !== '').map(encodeURIComponent)
  return Effect.succeed(new Response(null, { status: 302, headers: { Location: `/#app/${place.join('/')}` } }))
})

const isBelow = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)
/** Pages for signing in and out, and what tells agents how to. */
const signingIn = Effect.fnUntraced(function* (ask: Question) {
  const { request, url } = ask,
    people = yield* People
  const mine = isBelow(url.pathname, '/access') ? yield* Effect.result(held(ask, 64 * 1024)) : undefined
  if (mine?._tag === 'Failure') return Response.json(bodyOf(mine.failure), { status: 413 })
  const reply = yield* people.handle(mine === undefined ? request : again(ask, mine.success))
  if (reply?.status === 303 && url.pathname === '/access/signout') yield* leave(ask.header('Cookie') ?? '')
  return reply
})
const notOurs = () =>
  Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Origin not allowed' } }, { status: 403 })
/** Who speaks MCP hears of a mistake as before, without a word on how long an answer may be kept. */
const mcpDoor = (ask: Question) =>
  outward(doors.agent(ask)).pipe(
    Effect.catch((error) =>
      error._tag === 'Respond' ? Effect.fail(error) : respond(Response.json(bodyOf(error), { status: error.status })),
    ),
  )
/** A page on another site can make a browser send the cookie. It cannot make it send our Origin. */
function fromElsewhere({ request, url, header }: Question, origin: string): Response | null {
  const from = header('Origin')
  if (url.pathname === '/mcp') return from === undefined || from === origin ? null : notOurs()
  if (!isBelow(url.pathname, '/api') || request.method === 'GET' || from === origin) return null
  return Response.json({ refused: 'not_allowed', message: `Open Agent Tables at ${origin}` }, { status: 403 })
}

/** Nothing here. Whoever is not let in hears only that. */
const missing = (ask: Question) => {
  const { pathname } = ask.url
  const isAt = (prefix: string) => isBelow(pathname, prefix)
  const said = isAt('/v1')
    ? refuse('not_there', 'There is nothing here. See /v1/openapi.json')
    : isAt('/api')
      ? refuse('not_there', 'There is nothing at this address')
      : Effect.succeed(
          new Response('404 Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=UTF-8' } }),
        )
  return answered(ask, Effect.andThen(doors.doorOf(ask), said))
}
/** Nobody keeps what /v1 answers. */
const unkept = <R>({ handler, ...rest }: Route<R>): Route<R> => ({
  ...rest,
  handler: (ask) =>
    Effect.map(answered(ask, handler(ask)), (response) => {
      response.headers.set('Cache-Control', 'no-store')
      return response
    }),
})
const plain = <R>({ handler, ...rest }: Route<R>): Route<R> => ({
  ...rest,
  handler: (ask) => answered(ask, handler(ask)),
})
/** The type of a text as this server has always said it. A `Response` leaves out the space. */
function spaced(response: Response): Response {
  if (response.headers.get('Content-Type') === 'text/plain;charset=UTF-8')
    response.headers.set('Content-Type', 'text/plain; charset=UTF-8')
  return response
}

/** `origin` is the address people open, such as https://tables.example.com. `pages` are files that everybody may load. */
export function tablesApp(origin: string, pages: readonly Route[] = []) {
  const headers = securityHeaders(origin)
  const routes = [
    ...within('', mcpDoor, [mcp]).map(plain),
    ...[unkept(hookRoute), unkept(openApi(origin))],
    ...within('', doors.agent, programRoutes).map(unkept),
    ...[...visitorRoutes, meRoute],
    ...within('', doors.page, [...personRoutes, liveRoute]).map(plain),
    ...pages,
  ]
  return httpApp({
    open: [healthz, appPage],
    before: (ask) =>
      answered(
        ask,
        Effect.map(signingIn(ask), (reply) => reply ?? fromElsewhere(ask, origin)),
      ),
    routes,
    missing,
    after: (response, { url }) => secured(spaced(response), url.pathname, headers),
    // Who asks comes before how much they send, so the doors hold a request to its limit.
    maxBytes: Number.POSITIVE_INFINITY,
    refusals: tables.refusals,
  })
}
