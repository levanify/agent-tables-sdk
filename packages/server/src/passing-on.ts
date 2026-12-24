import { find, isRefusal, type Refusal, type Role, refuse, type Table, type View } from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Actor } from './people.ts'

/**
 * Whether somebody may let what is in a base out of it: to people without an account through a link, or into a
 * table of another base. Links and syncs both ask here, and a sync asks again each time it runs. So whoever may
 * see only a part of a base is stopped in this one place.
 */
export const mayPassOn = (bases: Bases, actor: Actor, base: string, needs: Role): Role | Refusal =>
  bases.access(actor, base, needs)

/** Finds the view that is to be passed on, by ID or name. A view that is only somebody else's stays theirs. */
export function viewToPassOn(
  bases: Bases,
  actor: Actor,
  asked: { readonly base: string; readonly table: string; readonly view: string },
  needs: Role,
): { readonly table: Table; readonly view: View } | Refusal {
  const may = mayPassOn(bases, actor, asked.base, needs)
  if (isRefusal(may)) return may
  const table = find('table', bases.read(asked.base).base.tables, asked.table)
  if (isRefusal(table)) return table
  const view = find('view', table.views, asked.view)
  if (isRefusal(view)) return view
  return view.owner === undefined || view.owner === actor.person.id
    ? { table, view }
    : refuse('not_allowed', `The view ${view.name} is only for whoever made it`)
}
