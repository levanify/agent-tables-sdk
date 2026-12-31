/** What a change looks like depends on who looks. */
import {
  type Base,
  type Both,
  type Change,
  isLimited,
  type LiveEvent,
  type Role,
  type Sight,
  seenChange,
} from '@agent-tables/engine'

/** A change, and the base on both sides of it. */
export interface Saved {
  readonly change: Change
  readonly before: Base
  readonly after: Base
}
export type News = (person: string, role: Role) => LiveEvent

export const seenBy = (sight: Sight, { change, before, after }: Saved): Change => {
  const both = (whole: Base): Both => ({ whole, seen: sight.of(whole) })
  return seenChange(change, both(before), both(after), sight)
}
/** What a page with this role is told about a change. */
const newsFor = (sight: Sight, role: Role, saved: Saved): LiveEvent => {
  const { change, before, after } = saved,
    [was, is] = [isLimited(before, role), isLimited(after, role)]
  // With other rules it is another base for them.
  if (was !== is || ((was || is) && change.puts.some(({ at }) => at.endsWith('/access'))))
    return { kind: 'anew', revision: change.revision }
  return { kind: 'changed', change: seenBy(sight, saved) }
}
/** The same for everybody, worked out once for each of them. */
export const newsOf = (sightOf: (person: string, role: Role) => Sight, saved: Saved): News => {
  const told = new Map<string, LiveEvent>()
  return (person, role) => {
    const key = `${person} ${role}`,
      event = told.get(key) ?? newsFor(sightOf(person, role), role, saved)
    told.set(key, event)
    return event
  }
}
