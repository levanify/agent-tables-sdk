/**
 * Only while the edges move: the services around the bases with the methods that code with promises knows. A refusal
 * is a value there. Nothing new is written against this.
 */
import type { LiveEvent, Refusal } from '@agent-tables/engine'
import { Cause, type Context, Deferred, Effect, Exit, Fiber, type ManagedRuntime, Stream } from 'effect'
import type { Fails, Refused } from './data/refusals.ts'
import { runner } from './old-core.ts'
import type { Actor } from './rules/people.ts'
import { Rooms as Service } from './services/live.ts'

export type Promised<S> = {
  readonly [P in keyof S]: S[P] extends (...given: infer Args) => Effect.Effect<infer A, infer E, infer _R>
    ? (
        ...given: Args
      ) => Promise<
        | Exclude<A, void>
        | ([undefined] extends [A] ? undefined : never)
        | (Extract<E, Refused> extends never ? never : Refusal)
      >
    : S[P]
}
/** A service with promises. What is no function of it has to be given, as it is not there before the server runs. */
export function promised<I, S extends object, K extends keyof S>(
  runtime: ManagedRuntime.ManagedRuntime<I, never>,
  service: Context.Key<I, S>,
  known: Pick<S, K>,
): Promised<S> {
  const run = runner(runtime)
  return new Proxy(known, {
    get: (target, name) =>
      name in target
        ? Reflect.get(target, name)
        : (...given: readonly unknown[]) =>
            run(
              Effect.flatMap(service, (one) => {
                const work: unknown = Reflect.get(one, name)
                return (work as (...given: readonly unknown[]) => Effect.Effect<unknown, Fails>)(...given)
              }),
            ),
  }) as unknown as Promised<S>
}

interface Who {
  readonly session: string
  readonly now: () => Promise<Actor | undefined>
}
export interface Rooms {
  /** Gives a function that ends the line. */
  readonly join: (
    who: Who,
    actor: Actor,
    base: string,
    after: number,
    send: (event: LiveEvent) => void,
  ) => Promise<() => void>
  readonly signedOut: (session: string) => void
  readonly tell: (base: string, event: LiveEvent) => Promise<void>
}
const isEnded = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
export function oldRooms<I extends Service>(runtime: ManagedRuntime.ManagedRuntime<I, never>): Rooms {
  const own = runtime as unknown as ManagedRuntime.ManagedRuntime<Service, never>
  return {
    join: async ({ session, now }, actor, base, after, send) => {
      const begun = Deferred.makeUnsafe<void, Fails>()
      const line = own.runFork(
        Stream.unwrap(
          Effect.map(Service, (rooms) => rooms.join({ session, now: Effect.promise(now) }, actor, base, after)),
        ).pipe(
          Stream.runForEach((event) =>
            Effect.andThen(
              Effect.sync(() => send(event)),
              Deferred.succeed(begun, undefined),
            ),
          ),
          // Who has left meanwhile needs no answer, and neither does anybody when the server stops.
          Effect.onExit((exit) => Deferred.done(begun, isEnded(exit) ? Exit.void : Exit.asVoid(exit))),
        ),
      )
      await Effect.runPromise(Deferred.await(begun))
      return () => void Effect.runFork(Fiber.interrupt(line))
    },
    signedOut: (session) => void own.runFork(Effect.flatMap(Service, (rooms) => rooms.signedOut(session))),
    tell: (base, event) => own.runPromise(Effect.flatMap(Service, (rooms) => rooms.tell(base, event))),
  }
}
