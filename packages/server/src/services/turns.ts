import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { makeLanes } from '@agent-kit/product/effect'
import { Context, Effect, Layer } from 'effect'

/** The turn that this work is in, if it is in one. */
const Inside = Context.Reference<{ isOver: boolean } | undefined>('tables/Turns/Inside', {
  defaultValue: () => undefined,
})

/**
 * One thing at a time for each base. Whatever is written because of what was read, such as a limit or the next
 * revision, is a turn. Here they wait in a queue, so that a busy base does not take all connections to the database,
 * and a lock keeps apart what another server does with the same base.
 */
export class Turns extends Context.Service<
  Turns,
  {
    readonly take: <A, E, R>(base: string, work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
    /** A turn that is one transaction. */
    readonly save: <A, E, R>(base: string, work: Effect.Effect<A, E, R>) => Effect.Effect<A, E | DatabaseError, R>
    /** For somebody who has the turn already. */
    readonly transaction: <A, E, R>(
      base: string,
      work: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | DatabaseError, R>
  }
>()('tables/Turns') {
  static readonly layer = Layer.effect(
    Turns,
    Effect.gen(function* () {
      const db = yield* Database,
        lanes = makeLanes<string>()
      const take = <A, E, R>(base: string, work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
        Effect.flatMap(Inside, (outer) => {
          if (outer?.isOver === false) return Effect.die(new Error('A turn inside of a turn would wait for itself'))
          const mine = { isOver: false }
          return lanes.in(
            base,
            work.pipe(
              Effect.provideService(Inside, mine),
              Effect.ensuring(
                Effect.sync(() => {
                  mine.isOver = true
                }),
              ),
            ),
          )
        })
      const transaction = <A, E, R>(base: string, work: Effect.Effect<A, E, R>) =>
        db.transaction(work, { lock: `base:${base}` }) as Effect.Effect<A, E | DatabaseError, R>
      return Turns.of({ take, transaction, save: (base, work) => take(base, transaction(base, work)) })
    }),
  )
}
