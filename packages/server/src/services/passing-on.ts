import { find, isLimited, type Role, type Table, type View } from '@agent-tables/engine'
import { Effect } from 'effect'
import { type Fails, orRefuse } from '../data/refusals.ts'
import type { Actor } from '../rules/people.ts'
import type { Bases, OpenBase } from './bases.ts'

type Asked = Bases['Service']

/**
 * The base for somebody who may let what is in it out of it: to people without an account through a link, or into
 * a table of another base. Links and syncs both ask here, and a sync asks again each time it runs. Whoever may see
 * or change only a part of a base is stopped in this one place.
 */
export const mayPassOn = (bases: Asked, actor: Actor, base: string, needs: Role): Effect.Effect<OpenBase, Fails> =>
  bases.openAll(actor, base, needs, 'you cannot pass on what is in it. Ask an owner')

/**
 * Whose links still show what they could pass on. Rules can come later, and then a link must not go on showing what is
 * hidden from who made it by now. Somebody who has left counts as somebody with the least access. An organization can
 * close all links at once.
 */
export const stillShows = Effect.fnUntraced(function* (
  bases: Asked,
  base: string,
  people: readonly string[],
): Effect.fn.Return<(person: string) => boolean, Fails> {
  const now = yield* bases.wholeOpen(base)
  if (now === undefined || !(yield* bases.mayBePublic(base))) return () => false
  const roles = yield* bases.rolesOf(base, people)
  return (person) => !isLimited(now.base, roles.get(person) ?? 'viewer')
})

/** Finds the view that is to be passed on, by ID or name. A view that is only somebody else's stays theirs. */
export const viewToPassOn = Effect.fnUntraced(function* (
  bases: Asked,
  actor: Actor,
  asked: { readonly base: string; readonly table: string; readonly view: string },
  needs: Role,
): Effect.fn.Return<{ readonly table: Table; readonly view: View }, Fails> {
  const may = yield* mayPassOn(bases, actor, asked.base, needs),
    table = yield* orRefuse(find('table', may.base.tables, asked.table))
  return { table, view: yield* orRefuse(find('view', table.views, asked.view)) }
})
