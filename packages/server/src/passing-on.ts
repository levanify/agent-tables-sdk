import type { Sql } from '@agent-kit/database'
import { find, isLimited, isRefusal, type Refusal, type Role, type Table, type View } from '@agent-tables/engine'
import type { Bases, OpenBase } from './bases.ts'
import type { Actor } from './people.ts'

/**
 * The base for somebody who may let what is in it out of it: to people without an account through a link, or into
 * a table of another base. Links and syncs both ask here, and a sync asks again each time it runs. Whoever may see
 * or change only a part of a base is stopped in this one place.
 */
export const mayPassOn = (
  bases: Bases,
  actor: Actor,
  base: string,
  needs: Role,
  sql?: Sql,
): Promise<OpenBase | Refusal> =>
  bases.openAll(actor, base, needs, 'you cannot pass on what is in it. Ask an owner', sql)

/**
 * Whose links still show what they could pass on. Rules can come later, and then a link must not go on showing what is
 * hidden from who made it by now. Somebody who has left counts as somebody with the least access. An organization can
 * close all links at once.
 */
export async function stillShows(
  bases: Bases,
  base: string,
  people: readonly string[],
  sql?: Sql,
): Promise<(person: string) => boolean> {
  const now = await bases.wholeOpen(base, sql)
  if (now === undefined || !(await bases.mayBePublic(base, sql))) return () => false
  const roles = await bases.rolesOf(base, people, sql)
  return (person) => !isLimited(now.base, roles.get(person) ?? 'viewer')
}

/** Finds the view that is to be passed on, by ID or name. A view that is only somebody else's stays theirs. */
export async function viewToPassOn(
  bases: Bases,
  actor: Actor,
  asked: { readonly base: string; readonly table: string; readonly view: string },
  needs: Role,
  sql?: Sql,
): Promise<{ readonly table: Table; readonly view: View } | Refusal> {
  const may = await mayPassOn(bases, actor, asked.base, needs, sql)
  if (isRefusal(may)) return may
  const table = find('table', may.base.tables, asked.table)
  if (isRefusal(table)) return table
  const view = find('view', table.views, asked.view)
  return isRefusal(view) ? view : { table, view }
}
