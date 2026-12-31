/** What outsiders reach, and tables that are filled from elsewhere. */
import { int, stored } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { syncAsked, syncChanged } from '../rules/sync-input.ts'
import { Forms, formPassword } from '../services/forms.ts'
import { Syncs } from '../services/syncs.ts'
import { linkSettings, ViewLinks } from '../services/view-links.ts'
import { act } from './action.ts'
import { ask, base } from './inputs.ts'
import { optional } from './shapes.ts'

const { table } = ask,
  link = Schema.String.annotate({ description: 'The ID of a link, l_...' })
const viewLink = Schema.Struct({
  ...{ id: Schema.String, table: Schema.String, view: Schema.String, name: Schema.String },
  ...{ address: optional(Schema.String), embed: optional(Schema.String), hasPassword: Schema.Boolean },
  ...{ ends: optional(Schema.String), csv: Schema.Boolean, madeBy: Schema.String, created: Schema.String },
  /** Why it does not work, or cannot be shown again. */
  problem: optional(Schema.String),
})
const synced = Schema.Struct({
  ...{ table: Schema.String, tableName: Schema.String, kind: Schema.Literals(['view', 'csv']), from: Schema.String },
  ...{ keeps: Schema.Boolean, minutes: optional(int), match: optional(Schema.String) },
  ...{ updated: Schema.NullOr(Schema.String), problem: Schema.NullOr(Schema.String), setUpBy: optional(Schema.String) },
})
const filled = Schema.Struct({ table: Schema.String, records: int, revision: int }),
  updated = Schema.Struct({ updated: Schema.String })
const filledIn = stored(filled),
  updatedIn = stored(updated)

export const shareActions = [
  act({
    name: 'list_view_links',
    description: 'The links that show a view of this base to anybody who has them, without an account.',
    scope: 'read',
    path: '/bases/:base/links',
    input: { base },
    answer: Schema.Struct({ links: Schema.Array(viewLink) }),
    run: Effect.fnUntraced(function* ({ base }, actor) {
      return yield* (yield* ViewLinks).list(actor, base)
    }),
  }),
  act({
    name: 'share_view',
    description:
      'Make a link that shows one view to anybody who has it, without an account. They see its records and visible fields and can change nothing. A link to a chart view shows only the chart, but the values it is drawn from can be read too, without the names of the records. Ask the person first, because this lets data out of the base. The reply has the address, and one for showing the view inside another site.',
    scope: 'write',
    path: '/bases/:base/links',
    input: { base, table, view: Schema.String.annotate({ description: 'The ID or name of a view' }), ...linkSettings },
    answer: viewLink,
    run: Effect.fnUntraced(function* ({ base, ...asked }, actor) {
      return yield* (yield* ViewLinks).add(actor, base, asked)
    }),
  }),
  act({
    name: 'change_view_link',
    description:
      'Change the password, the end or the CSV download of a link. A new address makes the old one stop at once.',
    scope: 'write',
    path: '/bases/:base/links/:link',
    input: { base, link, ...linkSettings, newAddress: Schema.optional(Schema.Boolean) },
    answer: viewLink,
    run: Effect.fnUntraced(function* ({ base, link, ...asked }, actor) {
      return yield* (yield* ViewLinks).change(actor, base, link, asked)
    }),
  }),
  act({
    name: 'remove_view_link',
    description: 'Remove a link to a view. It stops at once.',
    scope: 'write',
    path: '/bases/:base/links/:link/remove',
    input: { base, link },
    answer: Schema.Struct({ removed: Schema.String }),
    run: Effect.fnUntraced(function* ({ base, link }, actor) {
      yield* (yield* ViewLinks).remove(actor, base, link)
      return { removed: link }
    }),
  }),
  act({
    name: 'list_synced_tables',
    description: 'The tables of a base that are filled from elsewhere, with their last update and last problem.',
    scope: 'read',
    path: '/bases/:base/syncs',
    input: { base },
    answer: Schema.Struct({ syncs: Schema.Array(synced) }),
    run: Effect.fnUntraced(function* ({ base }, actor) {
      return yield* (yield* Syncs).list(actor, base)
    }),
  }),
  act({
    name: 'add_synced_table',
    description:
      'Add a table that is filled from a view of another base, or from a CSV address, and that follows it. Its records and synced fields change only there. Fields added next to them can be edited. The edit stopSync turns it into a table like any other.',
    scope: 'write',
    path: '/bases/:base/syncs',
    input: { base, ...syncAsked },
    answer: filled,
    run: Effect.fnUntraced(function* ({ base, ...asked }, actor) {
      return filledIn(yield* (yield* Syncs).add(actor, base, asked))
    }),
  }),
  act({
    name: 'change_synced_table',
    description: 'Change where a synced table is filled from, or how, and update it. Send only what changes.',
    scope: 'write',
    path: '/bases/:base/syncs/:table',
    input: { base, table, ...syncChanged },
    answer: updated,
    run: Effect.fnUntraced(function* ({ base, table, ...asked }, actor) {
      return updatedIn(yield* (yield* Syncs).change(actor, base, table, asked))
    }),
  }),
  act({
    name: 'update_synced_table',
    description: 'Bring a synced table up to its source now, without waiting for its next time.',
    scope: 'write',
    path: '/bases/:base/syncs/:table/update',
    input: { base, table },
    answer: Schema.Struct({ ...updated.fields, table: Schema.String }),
    run: Effect.fnUntraced(function* ({ base, table }, actor) {
      return { ...updatedIn(yield* (yield* Syncs).updateNow(actor, base, table)), table }
    }),
  }),
  act({
    name: 'set_form_password',
    description:
      'Ask for a password before a form shows its questions, or take the password away. Nobody can read it again, so tell the person what you set. read_base says which forms have one.',
    scope: 'write',
    path: '/bases/:base/forms/password',
    input: { base, form: Schema.String.annotate({ description: 'The ID or name of a form' }), password: formPassword },
    answer: Schema.Struct({ form: Schema.String, hasPassword: Schema.Boolean }),
    run: Effect.fnUntraced(function* ({ base, form, password }, actor) {
      return yield* (yield* Forms).setPassword(actor, base, form, password)
    }),
  }),
] as const
