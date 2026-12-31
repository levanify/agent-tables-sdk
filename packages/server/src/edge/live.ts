/** The line on which a page hears what others do. */
import { People } from '@agent-access/client/effect'
import { events, type ServerEvent } from '@agent-kit/product/effect'
import type { LiveEvent } from '@agent-tables/engine'
import { Cause, Effect, Stream } from 'effect'
import { personOf } from '../rules/people.ts'
import { Rooms, type Who } from '../services/live.ts'
import { on } from './answers.ts'
import { Person } from './doors.ts'
import { base, revisionIn } from './page-routes.ts'

const written = (event: LiveEvent): ServerEvent => ({
  data: JSON.stringify(event),
  // After "anew" the page has the base at that revision or later, and hears the rest from here on.
  ...(event.kind === 'changed' ? { id: String(event.change.revision) } : {}),
  ...(event.kind === 'anew' ? { id: String(event.revision) } : {}),
})
export const liveRoute = on(
  'GET',
  '/api/bases/:id/live',
  Effect.fnUntraced(function* (ask) {
    const { request, header, query } = ask,
      people = yield* People
    const who: Who = {
      session: header('Cookie') ?? '',
      now: Effect.map(people.who(request), (identity) => (identity === null ? undefined : personOf(identity))),
    }
    // A browser that connects again says which change it had last.
    const after = yield* revisionIn(header('Last-Event-ID') ?? query.after ?? 0),
      heard = (yield* Rooms).join(who, yield* Person, base(ask), after)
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
