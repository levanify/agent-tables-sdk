/** What pages and visitors can ask, as addresses. */
import { answerSharing, People } from '@agent-access/client/effect'
import type { Refusal } from '@agent-kit/product/effect'
import { Effect } from 'effect'
import { outward } from '../actions/action.ts'
import { type Asking, Csv, Kept, Visitor } from '../actions/page/asking.ts'
import { me } from '../actions/page/inbox.ts'
import { personAsks } from '../actions/page/index.ts'
import { sharing } from '../actions/page/shares.ts'
import { hookAsk, visitorAsks } from '../actions/page/visitors.ts'
import { Site } from '../actions/site.ts'
import { again, csvFile, held, json, keepable, on, part, type Question, Sent } from './answers.ts'
import { visitorOf } from './visitors.ts'

type Read = Parameters<Asking<never>['answer']>[0]['read']
/** The route of one definition. `usual` gives the body where the definition has no limit of its own. */
const routeOf = <R, U>({ method, path, answer }: Asking<R>, usual: Effect.Effect<Sent['Service'], never, U>) =>
  on(
    method,
    path,
    Effect.fnUntraced(function* (ask) {
      const { params, query, header } = ask,
        body = yield* usual
      const read: Read = (limit) => (limit === undefined ? Effect.succeed(body) : held(ask, limit.most, limit.refusal))
      const said = yield* answer({ params, query, header, read })
      if (said instanceof Csv) return csvFile(said.text, said.name)
      return said instanceof Kept ? yield* keepable(ask, said) : json(said || undefined)
    }, Effect.scoped),
  )

/** What a page hears before anybody is signed in. */
export const meRoute = on(
  'GET',
  '/api/me',
  Effect.fnUntraced(function* ({ request }) {
    return json(yield* me(yield* (yield* People).who(request)))
  }),
)
/** Whoever may not share hears it in the words of `<agent-share>`. */
const sorry = ({ code, message, status }: Refusal) => json({ error: { code, message } }, status)
const sharingRoute = on(
  ['GET', 'POST', 'DELETE'],
  '/api/bases/:id/sharing',
  Effect.fnUntraced(function* (ask) {
    const found = yield* outward(sharing(part(ask, 'id'))).pipe(Effect.catch((error) => Effect.succeed(sorry(error))))
    if (found instanceof Response) return found
    const reply = yield* answerSharing(yield* People, again(ask, yield* Sent), found.by, found.item)
    if (ask.request.method !== 'GET') yield* found.changed
    return reply
  }),
)
export const personRoutes = [...personAsks.map((asking) => routeOf(asking, Sent)), sharingRoute]

/** Who has no account is known by an address only, so that tries can be counted. */
const visitorIn = (ask: Question) => Effect.map(Site, ({ proxies }) => visitorOf(ask, proxies))
const nothing = Effect.succeed({ bytes: new Uint8Array(), text: '' })
const openRoute = <R>(asking: Asking<R>) => {
  const { handler, ...route } = routeOf(asking, nothing)
  return {
    ...route,
    handler: (ask: Parameters<typeof handler>[0]) => Effect.provideServiceEffect(handler(ask), Visitor, visitorIn(ask)),
  }
}
export const visitorRoutes = visitorAsks.map((asking) => openRoute(asking))
export const hookRoute = openRoute(hookAsk)
