import { Effect } from 'effect'
import { isNo } from '../data/as-values.ts'
import type { Fails } from '../data/refusals.ts'
import type { Actor } from '../rules/people.ts'
import type { Changes, Turn } from './changes.ts'
import type { Crowd } from './crowd.ts'

/**
 * For a transaction that starts with looking whether somebody may do what they ask, which also notes that they were
 * here. If they are refused, the transaction takes that back too, so it is noted once more.
 */
export const askedBy =
  (crowd: Crowd['Service']) =>
  <A>(actor: Actor, base: string, work: Effect.Effect<A, Fails>): Effect.Effect<A, Fails> =>
    Effect.tapError(work, (error) => (isNo(error) ? Effect.asVoid(crowd.enter(base, actor.identity)) : Effect.void))
/** A turn with a base for what somebody asks. */
export const turnFor = (changes: Changes['Service'], crowd: Crowd['Service']) => {
  const asked = askedBy(crowd)
  return <A>(actor: Actor, base: string, work: (turn: Turn) => Effect.Effect<A, Fails>): Effect.Effect<A, Fails> =>
    asked(actor, base, changes.alone(base, work))
}
