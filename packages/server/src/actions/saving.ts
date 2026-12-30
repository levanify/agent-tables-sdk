/** How an agent saves edits, and what it hears of them. */
import { isRefusal, pushesOthers, type RawEdit, unseenStay } from '@agent-tables/engine'
import type { Result } from '../action.ts'
import type { Parts } from '../http.ts'
import type { Actor } from '../people.ts'
import { newId } from '../tokens.ts'

/** Edits of one agent do not clash with each other, however far apart they are. */
export const sessionOf = (actor: Actor) => `agent ${actor.person.id} ${actor.shownAs}`

const mostMade = 500
export function save(
  bases: Parts['bases'],
  actor: Actor,
  base: string,
  baseRevision: number,
  edits: readonly RawEdit[],
  says: string,
  changeId = newId(''),
  operation?: { intent: string; fingerprint: string },
): Result {
  const change = bases.edit(actor, base, {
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
  const now = bases.open(actor, base),
    isPart = !isRefusal(now) && now.limited && pushesOthers(now.base, edits)
  return {
    revision: change.revision,
    change: change.id,
    made,
    ...(records > mostMade ? { madeRecords: records } : {}),
    ...(isPart ? { note: unseenStay } : {}),
  }
}
