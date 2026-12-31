import type { Sql } from '@agent-kit/database'
import { type Base, type LinkedView, type Refusal, refuse, showsMore } from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Actor } from './people.ts'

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
export async function mayShow(
  { sql, bases }: { readonly sql: Sql; readonly bases: Bases },
  actor: Actor,
  base: string,
  before: Base,
  after: Base,
): Promise<Refusal | undefined> {
  if (Object.values(after.forms).some(({ id, open }) => open && !before.forms[id]?.open))
    return bases.mayPublish(actor, base, sql)
  if (actor.mayPublish) return undefined
  // A link that has ended counts as well, because it can get a new end. Whoever made it and is gone still sees nothing
  // more than a viewer.
  const links = await sql.all(
    `SELECT DISTINCT l.in_table, l.view, coalesce(c.role, 'viewer') AS role FROM view_links l
     LEFT JOIN crowd c ON c.base = l.base AND c.person = l.person WHERE l.base = $1`,
    [base],
  )
  const shown = links.map(
    ({ in_table, view, role }) => ({ table: String(in_table), view: String(view), role }) as LinkedView,
  )
  return showsMore(before, after, shown) ? mayNotPublish() : undefined
}
