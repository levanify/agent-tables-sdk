import { Effect, Fiber, Layer } from 'effect'
import { Time } from './services/time.ts'

/** The time, and a way to be woken later. Tests bring one of their own. */
export interface Clock {
  readonly now: () => number
  /** It can be set, and it goes on while the machine sleeps, so who waits looks at it at least this often. */
  readonly lookEvery: number
  /** Gives a function that calls it off. */
  readonly after: (milliseconds: number, wake: () => Promise<void>) => () => void
}
export const realClock: Clock = {
  now: Date.now,
  lookEvery: 60_000,
  after: (milliseconds, wake) => {
    const timer = setTimeout(() => {
      wake().catch((error: unknown) => console.error('Something that was due failed:', error))
    }, milliseconds)
    // Waiting for a schedule does not keep the server from stopping.
    timer.unref()
    return () => clearTimeout(timer)
  },
}
/** The time by a clock that tests bring. What it wakes ends with the server at the latest. */
export const timeBy = ({ now, lookEvery, after }: Clock) =>
  Layer.effect(
    Time,
    Effect.gen(function* () {
      const scope = yield* Effect.scope,
        run = Effect.runPromiseWith(yield* Effect.context<never>())
      return Time.of({
        ...{ now: Effect.sync(now), lookEvery },
        after: (milliseconds, work) =>
          Effect.sync(() => {
            const callOff = after(milliseconds, () =>
              run(Effect.asVoid(Effect.flatMap(Effect.forkIn(work, scope), Fiber.await))),
            )
            return Effect.sync(callOff)
          }),
      })
    }),
  )
