/** What a change is before it is saved, and what may not happen in one. */
import {
  apply,
  type Base,
  type Both,
  type Change,
  type Done,
  inverse,
  isRefusal,
  mentionsIn,
  type Put,
  type RawEdit,
  type Refusal,
  type Role,
  refuse,
  request,
  sameRules,
  type Table,
  takenBack,
  type trashName,
} from '@agent-tables/engine'

/** What was deleted, newest first. */
export interface Trash {
  readonly items: readonly (ReturnType<typeof trashName> & {
    readonly item: string
    readonly byName: string
    readonly at: string
  })[]
  readonly count: number
  readonly next?: number
}

/** Who a change is by. Forms and workflows have no account. */
export interface Author {
  readonly by: string
  readonly byName: string
  readonly via: Change['via']
  readonly session: string
}
/** The base before the last change of it. */
export function before(base: Base, { id, puts }: Change): Base {
  const back = apply(base, inverse(puts))
  if (isRefusal(back)) throw new Error(`Change ${id} does not fit its base`)
  return back
}
/** Edits of somebody who sees everything but the personal views of others. */
export function requestIn(
  { whole, seen }: Both,
  edits: readonly RawEdit[],
  context: () => Parameters<typeof request>[2],
  role: Role,
): { readonly seen: Done; readonly whole?: undefined } | Refusal {
  const isPart = whole !== seen
  // On what they see first, so that they cannot reach the others, and hear nothing of them.
  if (isPart && edits.some(({ edit }) => edit.endsWith('View'))) {
    const no = request(seen, edits, context(), role)
    if (isRefusal(no)) return no
  }
  const done = request(whole, edits, context(), role)
  if (!isRefusal(done)) return { seen: done }
  const no = isPart ? request(seen, edits, context(), role) : done
  return isRefusal(no) ? no : done
}
/** Only an owner may change who sees what, also when that is part of going back. */
export const withSameRules = (role: Role, before: Base, done: Done | Refusal): Done | Refusal =>
  isRefusal(done) || role === 'owner' || sameRules(before, done.base)
    ? done
    : refuse('not_allowed', 'This would change who sees or changes what, and only an owner can')
export const rulesIn = (puts: readonly Put[]): readonly NonNullable<Table['access']>[] =>
  puts.flatMap(({ at, before, after }) =>
    [before, after].flatMap((one) => {
      const part = one as unknown as Table | null,
        access = at.endsWith('/access')
          ? (one as unknown as Table['access'] | null)
          : /^tables\/[^/]+$/.test(at)
            ? part?.access
            : null
      return access ?? []
    }),
  )
export const isTheirs = (view: unknown, person: string): boolean => {
  const owner = (view as { readonly owner?: string } | null)?.owner
  return owner !== undefined && owner !== person
}
export const isGone = (base: Base, place: string): boolean => {
  const [, table = '', part, id = ''] = place.split('/'),
    now = base.tables[table]
  return (part === undefined ? now : now?.[part as 'records' | 'fields' | 'views'][id]) === undefined
}
/** The people that a change names in comments, and that were not named there before. */
export function newlyMentioned(before: Base, after: Base, puts: readonly Put[]): readonly string[] {
  const comments = new Set(puts.flatMap(({ at }) => (at.startsWith('comments/') ? [at.split('/')[1] ?? ''] : [])))
  return [...comments].flatMap((id) => {
    const old = mentionsIn(before.comments[id]?.text ?? '')
    return mentionsIn(after.comments[id]?.text ?? '').filter((person) => !old.includes(person))
  })
}
/** The base before these changes, which are given from old to new. */
export function allTakenBack(now: Base, changes: readonly Change[]): Done | Refusal {
  const puts: Put[] = []
  let base = now
  for (const change of changes.toReversed()) {
    const done = takenBack(base, change)
    if (isRefusal(done)) return done
    puts.push(...done.puts)
    base = done.base
  }
  return { base, puts }
}
/** What was looked up and has to be there. If it is not, that is a mistake of ours. */
export function sure<T>(found: T | undefined, what: string): T {
  if (found === undefined) throw new Error(`${what} is not there`)
  return found
}
