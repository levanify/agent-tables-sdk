/**
 * Refusals as values. In a transaction a failure takes back everything that was written before it, so a refusal after
 * which something has to stay is a value until the transaction is over.
 */
import { Effect } from 'effect'
import { type Fails, type Outage, type Refused, refusals } from './refusals.ts'

export const isNo = (given: unknown): given is Refused => refusals.some((one) => given instanceof one)
/** The refusal in place of what was asked for. Everything else that goes wrong stays a failure. */
export const orNo = <A, R>(work: Effect.Effect<A, Fails, R>): Effect.Effect<A | Refused, Outage, R> =>
  Effect.catchIf(work, isNo, (no) => Effect.succeed(no))
/** Nothing in place of what was refused. */
export const orNothing = <A, R>(work: Effect.Effect<A, Fails, R>): Effect.Effect<A | undefined, Outage, R> =>
  Effect.catchIf(work, isNo, () => Effect.undefined)
/** The other way round, once the transaction is over. */
export const unlessNo = <A>(given: A): Effect.Effect<Exclude<A, Refused>, Extract<A, Refused>> =>
  isNo(given) ? Effect.fail(given as Extract<A, Refused>) : Effect.succeed(given as Exclude<A, Refused>)
