/** How an agent saves edits, and what it hears of them. */
import { pushesOthers, type RawEdit, unseenStay } from '@agent-tables/engine'
import { Effect } from 'effect'
import { isRefused } from '../data/refusals.ts'
import type { Actor } from '../rules/people.ts'
import { newId } from '../rules/tokens.ts'
import { Bases } from '../services/bases.ts'
import { Changes } from '../services/changes.ts'

/** Kept with each change. An agent has to have seen even its own changes: another chat may have made them. */
export const sessionOf = (actor: Actor) => `agent ${actor.person.id} ${actor.shownAs}`

/** So that somebody whose reply was lost can ask what became of it. */
interface Operation {
  readonly intent: string
  readonly fingerprint: string
}
const mostMade = 500
/** The same changeId again gives the first change, also as the second of the two. */
export const saveAs = Effect.fnUntraced(function* (
  actor: Actor,
  base: string,
  sent: {
    readonly revision: number
    readonly edits: readonly RawEdit[]
    readonly says: string
    readonly changeId?: string | undefined
    readonly operation?: Operation | undefined
  },
) {
  const { revision: baseRevision, edits, says, changeId = newId(''), operation } = sent
  const change = yield* (yield* Changes).edit(actor, base, {
    ...{ changeId, says, edits, baseRevision, session: sessionOf(actor) },
    ...(operation && { operation }),
  })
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
  const bases = yield* Bases
  // It is saved, so whoever loses the base at this moment still hears of it.
  const now = yield* bases.open(actor, base).pipe(Effect.catchIf(isRefused, () => Effect.undefined)),
    isPart = now?.limited === true && pushesOthers(now.base, edits)
  const said = {
    revision: change.revision,
    change: change.id,
    made,
    ...(records > mostMade ? { madeRecords: records } : {}),
    ...(isPart ? { note: unseenStay } : {}),
  }
  return [said, change] as const
})
/** What an agent hears of its edits. */
export const save = (...given: Parameters<typeof saveAs>) => Effect.map(saveAs(...given), ([said]) => said)
