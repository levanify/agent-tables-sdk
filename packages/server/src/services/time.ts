import { Clock, Context, Effect, Fiber, Layer } from 'effect'

/**
 * The time that work goes by which is due at some moment, and a way to be woken later. Tests bring one that stands
 * still. All else, such as how long a request may take, goes by the clock of the computer.
 */
export class Time extends Context.Service<
  Time,
  {
    /** In milliseconds. */
    readonly now: Effect.Effect<number>
    /** A clock can be set, and it goes on while the machine sleeps, so who waits looks at it at least this often. */
    readonly lookEvery: number
    /** Starts the work later, on its own. Gives what calls it off, which does nothing once the work has started. */
    readonly after: (milliseconds: number, work: Effect.Effect<void>) => Effect.Effect<Effect.Effect<void>>
  }
>()('tables/Time') {
  static readonly layer = Layer.effect(
    Time,
    Effect.gen(function* () {
      const scope = yield* Effect.scope
      return Time.of({
        now: Clock.currentTimeMillis,
        lookEvery: 60_000,
        // The work has a fiber of its own, so that it can call off a plan and does not end itself.
        after: (milliseconds, work) =>
          Effect.sleep(milliseconds).pipe(
            Effect.andThen(Effect.forkIn(work, scope)),
            Effect.forkIn(scope),
            Effect.map((waiting) => Effect.asVoid(Fiber.interrupt(waiting))),
          ),
      })
    }),
  )
}
