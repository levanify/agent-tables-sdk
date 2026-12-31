/** Who may open a base, links to views, forms with a password, and tables that are filled from elsewhere. */
import type { answerSharing } from '@agent-access/client/effect'
import { roles } from '@agent-tables/engine'
import { Effect, Schema } from 'effect'
import { refuse } from '../../data/refusals.ts'
import { syncAsked, syncChanged } from '../../rules/sync-input.ts'
import { Bases } from '../../services/bases.ts'
import { Catalog } from '../../services/catalog.ts'
import { Crowd } from '../../services/crowd.ts'
import { Forms, formPassword } from '../../services/forms.ts'
import { Syncs } from '../../services/syncs.ts'
import { linkSettings, ViewLinks } from '../../services/view-links.ts'
import { Site } from '../site.ts'
import { Person } from '../who.ts'
import { forPerson } from './asking.ts'

type Shared = Parameters<typeof answerSharing>[3]
/** A base as Agent Access shares it, for `<agent-share>`. */
export const sharing = Effect.fnUntraced(function* (id: string) {
  const actor = yield* Person,
    bases = yield* Bases,
    catalog = yield* Catalog,
    crowd = yield* Crowd,
    { origin } = yield* Site
  const role = yield* bases.access(actor, id),
    inside = yield* bases.organization(id)
  if (inside === null)
    return yield* refuse('not_allowed', 'This base belongs to nobody but you. Copy it into an organization to share')
  const item = {
    ...{ name: yield* bases.title(id), url: `${origin}/#${id}`, organization: inside, publicly: false },
    roles: role === 'owner' ? roles : [],
    list: bases.shares(id),
    put: (...given: Parameters<Shared['put']>) => catalog.share(id, ...given),
    remove: (...given: Parameters<Shared['remove']>) => catalog.unshare(id, ...given),
  }
  /** `changed` is for after a change: whom the base can name is another list then. */
  return { item, by: actor.identity, changed: crowd.load(id) }
})

const linked = Schema.Struct({ table: Schema.String, view: Schema.String, ...linkSettings })
const relinked = Schema.Struct({ ...linkSettings, newAddress: Schema.optional(Schema.Boolean) })

export const shareAsks = [
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/form-passwords',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      return { forms: yield* (yield* Forms).passwords(actor, id) }
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/form-passwords',
    body: Schema.Struct({ form: Schema.String, password: formPassword }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* Forms).setPassword(actor, id, body.form, body.password)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/links',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      return yield* (yield* ViewLinks).list(actor, id)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/links',
    body: linked,
    isExact: true,
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* ViewLinks).add(actor, id, body)
    }),
  }),
  forPerson({
    method: 'PATCH',
    path: '/api/bases/:id/links/:link',
    body: relinked,
    isExact: true,
    run: Effect.fnUntraced(function* ({ params: { id, link }, body }, actor) {
      return yield* (yield* ViewLinks).change(actor, id, link, body)
    }),
  }),
  forPerson({
    method: 'DELETE',
    path: '/api/bases/:id/links/:link',
    run: Effect.fnUntraced(function* ({ params: { id, link } }, actor) {
      yield* (yield* ViewLinks).remove(actor, id, link)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/syncs',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      return yield* (yield* Syncs).list(actor, id)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/syncs/from',
    query: Schema.Struct({ base: Schema.optional(Schema.String) }),
    run: Effect.fnUntraced(function* ({ params: { id }, query }, actor) {
      return yield* (yield* Syncs).choices(actor, id, query.base)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/syncs',
    body: Schema.Struct(syncAsked),
    isExact: true,
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* Syncs).add(actor, id, body)
    }),
  }),
  forPerson({
    method: 'PATCH',
    path: '/api/bases/:id/syncs/:table',
    body: Schema.Struct(syncChanged),
    isExact: true,
    run: Effect.fnUntraced(function* ({ params: { id, table }, body }, actor) {
      return yield* (yield* Syncs).change(actor, id, table, body)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/syncs/:table/update',
    run: Effect.fnUntraced(function* ({ params: { id, table } }, actor) {
      return yield* (yield* Syncs).updateNow(actor, id, table)
    }),
  }),
] as const
