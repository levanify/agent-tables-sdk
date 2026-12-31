import { Effect } from 'effect'
import { isNo } from '../data/as-values.ts'
import type { Fails } from '../data/refusals.ts'
import type { Actor } from '../rules/people.ts'
import type { Changes, Turn } from './changes.ts'
import type { Crowd } from './crowd.ts'

/**
 * A turn with a base for what somebody asks. It starts with looking whether they may do that, which also notes that
 * they were here. If they are refused, the transaction takes that back too, so it is noted once more.
 */
export const turnFor =
  (changes: Changes['Service'], crowd: Crowd['Service']) =>
  <A>(actor: Actor, base: string, work: (turn: Turn) => Effect.Effect<A, Fails>): Effect.Effect<A, Fails> =>
    Effect.tapError(changes.alone(base, work), (error) =>
      isNo(error) ? Effect.asVoid(crowd.enter(base, actor.identity)) : Effect.void,
    )
