import type { AccessFailure, People } from '@agent-access/client/effect'
import { Effect } from 'effect'

type Billing = People['Service']['credits']
type Asked = Parameters<NonNullable<Billing>['reserve']>[0]
/** Takes the credits, or gives them back if there was no answer. */
export type Settle = (isAnswered: boolean) => Effect.Effect<void>
const nothing: Settle = () => Effect.void

/** Holds the credits for one answer, where Agent Access counts them. Gives what settles it. */
export const hold = (
  credits: Billing,
  { organization, ...asked }: Omit<Asked, 'organization' | 'minutes'> & { readonly organization: string | null },
): Effect.Effect<Settle, AccessFailure> => {
  if (credits === null || asked.credits === 0 || organization === null) return Effect.succeed(nothing)
  return credits.reserve({ ...asked, organization, minutes: 10 }).pipe(
    Effect.map(
      ({ id }): Settle =>
        (isAnswered) =>
          // The answer is there. If this is not heard, the credits are free again by themselves.
          credits
            .settle({ id, credits: isAnswered ? asked.credits : 0 })
            .pipe(Effect.ignoreCause({ log: 'Error', message: 'Credits for an AI field could not be settled:' })),
    ),
    Effect.catchTag('AccessRefused', (error) =>
      // It was paid before the server stopped, and the answer was lost.
      error.code === 'already_paid' ? Effect.succeed(nothing) : Effect.fail(error),
    ),
  )
}
