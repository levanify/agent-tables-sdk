/**
 * Who comes in. A door asks who it is first, then how much they send, and only then whom the base can name. What is
 * behind one can be reached in no other way: it needs a `Person` or an `Entrance`, and only a door gives them.
 */
import { People, Respond } from '@agent-access/client/effect'
import type { Entered } from '@agent-kit/product/effect'
import { Context, Effect } from 'effect'
import { Agent, Asked } from '../actions/action.ts'
import { type Fails, NotAllowed, refuse, SignedOut } from '../data/refusals.ts'
import { type Actor, agentOf, personOf } from '../rules/people.ts'
import { Crowd } from '../services/crowd.ts'
import { held, no, part, type Question, Sent, usual } from './answers.ts'

/** Somebody who is signed in, at a page. */
export class Person extends Context.Service<Person, Actor>()('tables/Person') {}
/** An agent, with what its calls work with and who hears of them. */
export class Entrance extends Context.Service<Entrance, Entered<Agent>>()('tables/Entrance') {}

/** Whoever is asked for by a request that only an agent sends. */
const isForAgents = (path: string) => path === '/mcp' || path.startsWith('/v1/')
/** What people without an account reach: forms, shared views, and webhooks with a secret of their own. */
const isOpen = (path: string) => /^\/(api\/(forms|views)\/|v1\/(hooks\/|openapi\.json$))/.test(path)

/** The body, unless nothing is read of it here. A file has a limit of its own, which depends on the server. */
const sent = Effect.fnUntraced(function* (ask: Question) {
  const { pathname } = ask.url
  if (ask.request.method === 'GET' || /^\/api\/bases\/[^/]+\/files$/.test(pathname))
    return { bytes: new Uint8Array(), text: '' }
  return yield* held(ask, pathname === '/api/bases/import' ? 100 * 1024 * 1024 : usual)
})
const whoIsIt = Effect.fnUntraced(function* ({ request }: Question) {
  const identity = yield* (yield* People).who(request)
  return identity === null ? yield* refuse('signed_out', 'Sign in first') : personOf(identity)
})
/** For pages. */
export const page = Effect.fnUntraced(function* (ask: Question) {
  const actor = yield* whoIsIt(ask),
    body = yield* sent(ask)
  // Whom a base can name is known elsewhere, and what follows cannot wait for it.
  if (ask.params['id'] !== undefined) yield* (yield* Crowd).load(part(ask, 'id'))
  return Context.make(Person, actor).pipe(Context.add(Sent, body))
})
const signIn = new SignedOut({ message: 'Say which agent this is: Authorization: Bearer ...' })
const mayNotRead = new NotAllowed({
  message: 'This agent may not read bases. Connect it again and let it',
})
/** For agents and programs. */
export const agent = Effect.fnUntraced(function* (ask: Question) {
  const people = yield* People,
    isMcp = ask.url.pathname === '/mcp'
  const identity = yield* people.agent(ask.request).pipe(
    Effect.catchTag('Respond', (answer) => {
      // Who speaks MCP knows what to do with this answer.
      if (isMcp) return Effect.fail(answer)
      const challenge = answer.response.headers.get('WWW-Authenticate') ?? 'Bearer'
      return Effect.fail(new Respond({ response: no(signIn, { 'WWW-Authenticate': challenge }) }))
    }),
  )
  if (!identity.scopes.includes('read')) return yield* mayNotRead
  const body = yield* sent(ask)
  const services = Context.make(Agent, agentOf(identity))
  return Context.make(Entrance, {
    scopes: identity.scopes,
    services: isMcp ? Context.add(services, Asked, 'An MCP tool') : services,
    record: (done) => people.record(identity, done),
  }).pipe(Context.add(Sent, body))
})
/** The door that an address is behind, also where there is nothing: who is not let in does not hear that. */
export const doorOf = (ask: Question): Effect.Effect<unknown, Fails | Respond, People | Crowd> => {
  const { pathname } = ask.url
  if (pathname === '/api/me' || isOpen(pathname)) return Effect.void
  if (isForAgents(pathname)) return agent(ask)
  return pathname.startsWith('/api/') ? page(ask) : Effect.void
}
