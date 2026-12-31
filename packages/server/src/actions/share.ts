import { isRefusal } from '@agent-tables/engine'
import { Schema } from 'effect'
import { action } from '../action.ts'
import { formPassword } from '../forms.ts'
import { syncAsked, syncChanged } from '../sync-input.ts'
import { linkSettings } from '../view-links.ts'
import { ask, base } from './inputs.ts'

const { table } = ask,
  link = Schema.String.annotate({ description: 'The ID of a link, l_...' })

/** What outsiders reach, and tables that are filled from elsewhere. */
export const shareActions = [
  action(
    {
      name: 'list_view_links',
      says: 'The links that show a view of this base to anybody who has them, without an account.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/links',
    },
    { base },
    ({ links }, actor, { base }) => links.list(actor, base),
  ),
  action(
    {
      name: 'share_view',
      says: 'Make a link that shows one view to anybody who has it, without an account. They see its records and visible fields and can change nothing. A link to a chart view shows only the chart, but the values it is drawn from can be read too, without the names of the records. Ask the person first, because this lets data out of the base. The reply has the address, and one for showing the view inside another site.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/links',
    },
    { base, table, view: Schema.String.annotate({ description: 'The ID or name of a view' }), ...linkSettings },
    ({ links }, actor, { base, ...asked }) => links.add(actor, base, asked),
  ),
  action(
    {
      name: 'change_view_link',
      says: 'Change the password, the end or the CSV download of a link. A new address makes the old one stop at once.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/links/:link',
    },
    { base, link, ...linkSettings, newAddress: Schema.optional(Schema.Boolean) },
    ({ links }, actor, { base, link, ...asked }) => links.change(actor, base, link, asked),
  ),
  action(
    {
      name: 'remove_view_link',
      says: 'Remove a link to a view. It stops at once.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/links/:link/remove',
    },
    { base, link },
    async ({ links }, actor, { base, link }) => (await links.remove(actor, base, link)) ?? { removed: link },
  ),
  action(
    {
      name: 'list_synced_tables',
      says: 'The tables of a base that are filled from elsewhere, with their last update and last problem.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/syncs',
    },
    { base },
    ({ syncs }, actor, { base }) => syncs.list(actor, base),
  ),
  action(
    {
      name: 'add_synced_table',
      says: 'Add a table that is filled from a view of another base, or from a CSV address, and that follows it. Its records and synced fields change only there. Fields added next to them can be edited. The edit stopSync turns it into a table like any other.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/syncs',
    },
    { base, ...syncAsked },
    ({ syncs }, actor, { base, ...asked }) => syncs.add(actor, base, asked),
  ),
  action(
    {
      name: 'change_synced_table',
      says: 'Change where a synced table is filled from, or how, and update it. Send only what changes.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/syncs/:table',
    },
    { base, table, ...syncChanged },
    ({ syncs }, actor, { base, table, ...asked }) => syncs.change(actor, base, table, asked),
  ),
  action(
    {
      name: 'update_synced_table',
      says: 'Bring a synced table up to its source now, without waiting for its next time.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/syncs/:table/update',
    },
    { base, table },
    async ({ syncs }, actor, { base, table }) => {
      const done = await syncs.updateNow(actor, base, table)
      return isRefusal(done) ? done : { ...done, table }
    },
  ),
  action(
    {
      name: 'set_form_password',
      says: 'Ask for a password before a form shows its questions, or take the password away. Nobody can read it again, so tell the person what you set. read_base says which forms have one.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/forms/password',
    },
    { base, form: Schema.String.annotate({ description: 'The ID or name of a form' }), password: formPassword },
    ({ forms }, actor, { base, form, password }) => forms.setPassword(actor, base, form, password),
  ),
] as const
