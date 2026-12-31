/** What becomes of the requests that are on their way when the server is asked to stop. */
import { type App, respond, Stopping } from '@agent-kit/product/effect'
import { Deferred, Effect } from 'effect'

/** After this long, `serve` ends the connections that are left. */
export const lastAnswers = '5 seconds'
/** So what waits then, such as for a far server, has nobody to answer to any more. */
const over = Effect.flatMap(Stopping, Deferred.await).pipe(
  Effect.andThen(Effect.sleep(lastAnswers)),
  Effect.andThen(Effect.sleep('100 millis')),
  Effect.andThen(respond(new Response(null, { status: 503 }))),
)
const held = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(Effect.interruptible(work), Effect.interruptible(over))

/** The type of a text as this server has always said it. A `Response` leaves out the space. */
function spaced(response: Response): Response {
  if (response.headers.get('Content-Type') === 'text/plain;charset=UTF-8')
    response.headers.set('Content-Type', 'text/plain; charset=UTF-8')
  return response
}

/** `serve` waits for every handler, however long it takes. These end with the connections. */
export function cutOff<R>({ before, routes, missing, after, ...app }: App<R>): App<R> {
  return {
    ...app,
    after: (response, ask) => spaced(after?.(response, ask) ?? response),
    ...(before && { before: (ask) => held(before(ask)) }),
    ...(missing && { missing: (ask) => held(missing(ask)) }),
    routes: routes.map(({ handler, ...route }) => ({ ...route, handler: (ask) => held(handler(ask)) })),
  }
}
