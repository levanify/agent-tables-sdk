import type { DatabaseError } from '@agent-kit/database/effect'
import { Deferred, Effect } from 'effect'
import { Going } from './going.ts'
import { Time } from './time.ts'

/** Looks after what is due, one look at a time, and wakes up for the next. */
export interface Alarm {
  /**
   * Looks now, and waits until that is over. Whoever asks while it looks gets one more look, which sees what they did.
   * What a look sets off must not wait for it, or the two wait for each other.
   */
  readonly look: Effect.Effect<void>
  /** Looks now, and nobody waits for it. */
  readonly start: Effect.Effect<void>
  /** Looks after the work at hand, so that who made a change need not wait. */
  readonly soon: Effect.Effect<void>
  /** Finds out when to look next. */
  readonly wait: Effect.Effect<void>
}
/**
 * `look` deals with its own errors. `next` gives when something is due that is not due yet, or never. It stops with
 * the scope.
 */
export const makeAlarm = Effect.fnUntraced(function* (
  look: Effect.Effect<void>,
  next: Effect.Effect<number | undefined, DatabaseError>,
  shortestWait = 0,
) {
  const time = yield* Time,
    going = yield* Going
  let looking: Deferred.Deferred<void> | undefined,
    isAskedAgain = false,
    isClosed = false,
    // Counts what was planned, so that a plan which took a while to make does not replace a newer one.
    plan = 0,
    callOff: Effect.Effect<void> = Effect.void

  const wakeIn = (milliseconds: number, mine: number): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (isClosed || mine !== plan) return Effect.void
      const before = callOff
      return before.pipe(
        Effect.andThen(
          time.after(
            milliseconds,
            Effect.suspend(() => lookNow),
          ),
        ),
        Effect.flatMap((off) =>
          Effect.sync(() => {
            callOff = off
          }),
        ),
      )
    })
  const wait = Effect.gen(function* () {
    if (isClosed) return
    const mine = ++plan
    let due: number | undefined
    yield* next.pipe(
      Effect.tap((at) =>
        Effect.sync(() => {
          due = at
        }),
      ),
      Effect.ignoreCause({ log: 'Error', message: 'It is not known what is due next, so that is asked again later:' }),
    )
    const now = yield* time.now
    yield* wakeIn(Math.max(shortestWait, Math.min((due ?? Infinity) - now, time.lookEvery)), mine)
  })
  const lookUntilDone = Effect.gen(function* () {
    do {
      isAskedAgain = false
      yield* look
      yield* wait
    } while (isAskedAgain && !isClosed)
  })
  /** Gives what is over when the look is. In one piece, or who leaves in the middle would leave it looking for ever. */
  const begin = Effect.uninterruptible(
    Effect.suspend(() => {
      isAskedAgain = true
      if (looking !== undefined) return Effect.succeed(looking)
      const mine = Deferred.makeUnsafe<void>()
      looking = mine
      const over = Effect.suspend(() => {
        looking = undefined
        return Deferred.succeed(mine, undefined)
      })
      return going.start('Looking after what is due', Effect.ensuring(lookUntilDone, over)).pipe(Effect.as(mine))
    }),
  )
  const lookNow: Effect.Effect<void> = Effect.suspend(() =>
    isClosed ? Effect.void : Effect.flatMap(begin, Deferred.await),
  )
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      isClosed = true
      plan++
      return callOff
    }),
  )
  return {
    look: lookNow,
    start: Effect.suspend(() => (isClosed ? Effect.void : Effect.asVoid(begin))),
    soon: Effect.suspend(() => wakeIn(0, ++plan)),
    wait,
  } satisfies Alarm
})
