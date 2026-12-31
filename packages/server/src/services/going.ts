import { Context, Effect, Exit, Latch, Layer, Scope } from 'effect'

/** How long what is going on may take when the server stops. */
const longestEnd = '10 seconds'

/** What goes on beside the requests, and the requests themselves, so that closing can wait for them. */
export class Going extends Context.Service<
  Going,
  {
    /** Nobody waits for this, so what goes wrong is said here. It is in no transaction of who starts it. */
    readonly start: <E>(what: string, work: Effect.Effect<unknown, E>) => Effect.Effect<void>
    /** Closing waits for this too. */
    readonly watch: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  }
>()('tables/Going') {
  static readonly layer = Layer.effect(
    Going,
    Effect.gen(function* () {
      const idle = Latch.makeUnsafe(true),
        beside = yield* Scope.make(),
        context = yield* Effect.context<never>()
      let count = 0
      yield* Effect.addFinalizer(() =>
        idle.await.pipe(Effect.timeoutOption(longestEnd), Effect.andThen(Scope.close(beside, Exit.void))),
      )
      const begins = Effect.sync(() => {
          count++
          idle.closeUnsafe()
        }),
        ends = Effect.sync(() => {
          count--
          if (count === 0) idle.openUnsafe()
        })
      const watch = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
        Effect.acquireUseRelease(
          begins,
          () => work,
          () => ends,
        )
      return Going.of({
        watch,
        start: (what, work) =>
          work.pipe(
            Effect.ignoreCause({ log: 'Error', message: `${what} failed:` }),
            Effect.updateContext((_: Context.Context<never>) => context),
            watch,
            Effect.forkIn(beside, { startImmediately: true }),
            Effect.asVoid,
          ),
      })
    }),
  )
}
