/** How an agent saves edits, and what it hears of them. */
import { type Change, isRefusal, pushesOthers, type RawEdit, unseenStay } from '@agent-tables/engine'
import type { Answer } from '../action.ts'
import type { Parts } from '../http.ts'
import type { Actor } from '../people.ts'
import { newId } from '../rules/tokens.ts'

/** Kept with each change. An agent has to have seen even its own changes: another chat may have made them. */
export const sessionOf = (actor: Actor) => `agent ${actor.person.id} ${actor.shownAs}`

const mostMade = 500
/** What an agent hears of an edit. The same changeId again gives the first change, so `how` gets that one. */
export async function save(
  bases: Parts['bases'],
  actor: Actor,
  base: string,
  baseRevision: number,
  edits: readonly RawEdit[],
  says: string,
  changeId = newId(''),
  operation?: { intent: string; fingerprint: string },
  how?: (change: Change) => object,
): Promise<Answer> {
  const change = await bases.edit(actor, base, {
    changeId,
    says,
    edits,
    baseRevision,
    session: sessionOf(actor),
    ...(operation && { operation }),
  })
  if (isRefusal(change)) return change
  // The ID is the last part of the place of everything that is new.
  const news = change.puts.filter(
      ({ before, after }) =>
        before === null && after !== null && typeof after === 'object' && !Array.isArray(after) && 'id' in after,
    ),
    isRecord = ({ at }: { readonly at: string }) => at.split('/').at(-2) === 'records',
    records = news.filter(isRecord).length,
    // Nobody reads thousands of IDs, and an app cuts off the whole reply because of them.
    made = (records > mostMade ? news.filter((one) => !isRecord(one)) : news).map(
      ({ at }) => at.split('/').at(-1) ?? '',
    )
  const now = await bases.open(actor, base),
    isPart = !isRefusal(now) && now.limited && pushesOthers(now.base, edits)
  return {
    revision: change.revision,
    change: change.id,
    made,
    ...(records > mostMade ? { madeRecords: records } : {}),
    ...(isPart ? { note: unseenStay } : {}),
    ...how?.(change),
  }
}
