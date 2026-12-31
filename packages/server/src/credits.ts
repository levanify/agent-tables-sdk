import { AccessError, type People } from '@agent-access/client'

type Asked = Parameters<NonNullable<People['credits']>['reserve']>[0]
/**
 * Holds the credits for one answer, where Agent Access counts them. What it gives takes them, or gives them back if
 * there was no answer.
 */
export async function hold(
  credits: People['credits'],
  { organization, ...asked }: Omit<Asked, 'organization' | 'minutes'> & { readonly organization: string | null },
): Promise<(isAnswered: boolean) => Promise<void>> {
  if (credits === null || asked.credits === 0 || organization === null) return async () => undefined
  try {
    const { id } = await credits.reserve({ ...asked, organization, minutes: 10 })
    return async (isAnswered) => {
      // The answer is there. If this is not heard, the credits are free again by themselves.
      await credits.settle({ id, credits: isAnswered ? asked.credits : 0 }).catch((error: unknown) => {
        console.error('Credits for an AI field could not be settled:', error)
      })
    }
  } catch (error) {
    // It was paid before the server stopped, and the answer was lost.
    if (error instanceof AccessError && error.code === 'already_paid') return async () => undefined
    throw error
  }
}
