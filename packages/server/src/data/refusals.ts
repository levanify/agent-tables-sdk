/** Why something was not done. An engine rule gives a `Refusal` as a value; from a service on it is one of these errors. */
import type { AccessFailure } from '@agent-access/client/effect'
import type { DatabaseError, FileTooLarge, StorageUnavailable } from '@agent-kit/database/effect'
import { refusal } from '@agent-kit/product/effect'
import { isRefusal, type Reason, type Refusal } from '@agent-tables/engine'
import { Effect } from 'effect'

export class Invalid extends refusal<Invalid>()('Invalid', { status: 400, code: 'invalid' }) {}
export class NoChange extends refusal<NoChange>()('NoChange', { status: 400, code: 'no_change' }) {}
export class SignedOut extends refusal<SignedOut>()('SignedOut', { status: 401, code: 'signed_out' }) {}
export class NeedsPassword extends refusal<NeedsPassword>()('NeedsPassword', { status: 401, code: 'needs_password' }) {}
export class NotAllowed extends refusal<NotAllowed>()('NotAllowed', { status: 403, code: 'not_allowed' }) {}
export class NotThere extends refusal<NotThere>()('NotThere', { status: 404, code: 'not_there' }) {}
export class ChangedSince extends refusal<ChangedSince>()('ChangedSince', { status: 409, code: 'changed_since' }) {}
export class TooLarge extends refusal<TooLarge>()('TooLarge', { status: 413, code: 'too_large' }) {}
export class TooMany extends refusal<TooMany>()('TooMany', { status: 429, code: 'too_many' }) {}

/** Rules of the engine can end in any of them, so an action that asks one lists them all. */
export const refusals = [
  Invalid,
  NoChange,
  SignedOut,
  NeedsPassword,
  NotAllowed,
  NotThere,
  ChangedSince,
  TooLarge,
  TooMany,
] as const
export type Refused = (typeof refusals)[number]['Type']
/** What the database and Agent Access can answer at any time. Nobody lists it, and an edge knows what to say. */
export type Outage = DatabaseError | StorageUnavailable | FileTooLarge | AccessFailure
/** All that a service of this product can fail with. */
export type Fails = Refused | Outage

const byReason = {
  invalid: Invalid,
  no_change: NoChange,
  signed_out: SignedOut,
  needs_password: NeedsPassword,
  not_allowed: NotAllowed,
  not_there: NotThere,
  changed_since: ChangedSince,
  too_large: TooLarge,
  too_many: TooMany,
} satisfies Record<Reason, (typeof refusals)[number]>

/** `return yield* refuse('not_there', 'There is no such base')` */
export const refuse = <const R extends Reason>(
  reason: R,
  message: string,
): Effect.Effect<never, InstanceType<(typeof byReason)[R]>> =>
  Effect.fail(new byReason[reason]({ message }) as InstanceType<(typeof byReason)[R]>)
/** Whether it is one of ours, and not that something else could not be reached. */
export const isRefused = (error: Fails): error is Refused => refusals.some((one) => error instanceof one)
/** What a rule of the engine gave, or its refusal as an error. */
export const orRefuse = <T>(given: T | Refusal): Effect.Effect<Exclude<T, Refusal>, Refused> =>
  isRefusal(given) ? refuse(given.refused, given.message) : Effect.succeed(given as Exclude<T, Refusal>)
