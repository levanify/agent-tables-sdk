/** The line on which a page hears what others do. */
import type { Identity } from '@agent-access/client/effect'
import { Effect, Stream } from 'effect'
import type { Fails } from '../../data/refusals.ts'
import { personOf } from '../../rules/people.ts'
import { Rooms } from '../../services/live.ts'
import { known, sentRevision } from '../reading.ts'
import { Person } from '../who.ts'

interface Joining {
  readonly base: string
  /** The change that the page had last. */
  readonly after: unknown
  /** The same for all windows of one browser. */
  readonly session: string
  /** Who that is now, asked again from time to time. */
  readonly now: Effect.Effect<Identity | null, Fails>
}
/** Each event, with the revision that a page has after it. */
export const hear = Effect.fnUntraced(function* ({ base, after, session, now }: Joining) {
  const who = {
    session,
    now: Effect.map(now, (identity) => (identity === null ? undefined : personOf(identity))),
  }
  const from = yield* known(sentRevision, after)
  return (yield* Rooms).join(who, yield* Person, base, from).pipe(
    Stream.map((event) => {
      if (event.kind === 'changed') return { event, revision: event.change.revision }
      // After "anew" the page has the base at that revision or later, and hears the rest from here on.
      return event.kind === 'anew' ? { event, revision: event.revision } : { event }
    }),
  )
})
/** Ends all lines of a browser that signs out. */
export const leave = (session: string) => Effect.flatMap(Rooms, (rooms) => rooms.signedOut(session))
