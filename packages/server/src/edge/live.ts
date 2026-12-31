/** The line on which a page hears what others do. */
import { People } from '@agent-access/client/effect'
import { events, type ServerEvent } from '@agent-kit/product/effect'
import { Cause, Effect, Stream } from 'effect'
import { hear } from '../actions/page/live.ts'
import { on, part } from './answers.ts'

interface Heard {
  readonly event: object
  readonly revision?: number
}
const written = ({ event, revision }: Heard): ServerEvent => ({
  data: JSON.stringify(event),
  ...(revision === undefined ? {} : { id: String(revision) }),
})
export const liveRoute = on(
  'GET',
  '/api/bases/:id/live',
  Effect.fnUntraced(function* (ask) {
    const { request, header, query } = ask,
      people = yield* People
    const heard = yield* hear({
      base: part(ask, 'id'),
      // A browser that connects again says which change it had last.
      after: header('Last-Event-ID') ?? query.after ?? 0,
      session: header('Cookie') ?? '',
      now: people.who(request),
    })
    const said = heard.pipe(
      Stream.map(written),
      Stream.catchCause((cause) =>
        Stream.fromEffectDrain(
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logError(`GET ${ask.url.pathname} failed:`, Cause.squash(cause)),
        ),
      ),
    )
    return yield* events(said, { beat: '20 seconds', headers: { 'X-Accel-Buffering': 'no' } })
  }),
)
