import { Context, Effect, Layer } from 'effect'
import { Time } from './time.ts'

const mostKept = 10_000

/** Counts what happens in a minute. Only in memory: a restart forgets it. */
export class Counts extends Context.Service<
  Counts,
  {
    /** Counts one more, and gives how many there were in this minute. */
    readonly count: (what: string) => Effect.Effect<number>
  }
>()('tables/Counts') {
  static readonly layer = Layer.effect(
    Counts,
    Effect.gen(function* () {
      const time = yield* Time,
        counts = new Map<string, { count: number; readonly until: number }>()
      return Counts.of({
        count: (what) =>
          Effect.map(time.now, (now) => {
            const before = counts.get(what),
              minute = before === undefined || before.until < now ? { count: 0, until: now + 60_000 } : before
            minute.count++
            if (counts.size > mostKept) counts.clear()
            counts.set(what, minute)
            return minute.count
          }),
      })
    }),
  )
}
