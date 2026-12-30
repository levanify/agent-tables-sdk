import { type Base, type LinkedView, type Refusal, refuse, showsMore } from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Actor } from './people.ts'
import type { Store } from './store.ts'

/**
 * The one rule about people without an account: whatever shows them more needs `publish`. That is a public link, an
 * open form, more of a base in one of these, and another password for a form or none.
 */
export const mayNotPublish = (): Refusal =>
  refuse(
    'not_allowed',
    'This agent may not open anything to people without an account. Its person can do it, or connect it again and let it publish',
  )

/** Why this change may not be made, if strangers would see more after it. Undo and an earlier version can do that too. */
export function mayShow(
  { store, bases }: { readonly store: Store; readonly bases: Bases },
  actor: Actor,
  base: string,
  before: Base,
  after: Base,
): Refusal | undefined {
  if (Object.values(after.forms).some(({ id, open }) => open && !before.forms[id]?.open))
    return bases.mayPublish(actor, base)
  if (actor.mayPublish) return undefined
  // A link that has ended counts as well, because it can get a new end.
  const links = store.all('SELECT DISTINCT in_table, view, person FROM view_links WHERE base = ?', base).map(
    ({ in_table, view, person }): LinkedView => ({
      table: String(in_table),
      view: String(view),
      role: bases.roleOf(base, String(person)) ?? 'viewer',
    }),
  )
  return showsMore(before, after, links) ? mayNotPublish() : undefined
}
