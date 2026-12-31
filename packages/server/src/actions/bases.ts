/** Bases themselves, their history and their trash. */
import { describeBase, fileOfBase, isRefusal, refuse } from '@agent-tables/engine'
import { int, trimmedText, whole, withDefault } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { action } from '../action.ts'
import { trashItems } from '../bases.ts'
import { newId } from '../rules/tokens.ts'
import { base, changeId, revision, title } from './inputs.ts'
import { sessionOf } from './saving.ts'

export const baseActions = [
  action(
    {
      name: 'list_bases',
      kit: { home: 'text' },
      says: 'The bases this person can open, newest change first. With a text, only those that have it in their title.',
      reads: true,
      method: 'GET',
      path: '/bases',
    },
    { text: Schema.optional(trimmedText(200, 1)) },
    async ({ bases, origin }, actor, { text = '' }) => ({
      bases: (await bases.list(actor))
        .filter(({ title }) => title.toLowerCase().includes(text.toLowerCase()))
        .map((one) => ({ ...one, address: `${origin}/#${one.id}` })),
    }),
  ),
  action(
    {
      name: 'create_base',
      kit: {},
      says: 'Make an empty base. Only this person can open it until they share it.',
      reads: false,
      method: 'POST',
      path: '/bases',
    },
    { title },
    async ({ bases, origin }, actor, { title }) => {
      const made = await bases.create(actor, title)
      return isRefusal(made) ? made : { base: made, revision: 0, address: `${origin}/#${made}` }
    },
  ),
  action(
    {
      name: 'rename_base',
      says: 'Give a base another name. Everybody in it sees the new one.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/rename',
    },
    { base, title },
    async ({ bases }, actor, { base, title }) => (await bases.rename(actor, base, title)) ?? { base, title },
  ),
  action(
    {
      name: 'duplicate_base',
      says: 'Make a copy of a base with its records and files. Only this person can open the copy. It has no comments, its forms are closed, its workflows are off and nothing fills its tables from elsewhere.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/duplicate',
    },
    { base, title: title.annotate({ description: 'The name of the copy' }) },
    async ({ bases, origin }, actor, { base, title }) => {
      const made = await bases.duplicate(actor, base, title)
      return isRefusal(made) ? made : { base: made, revision: 0, address: `${origin}/#${made}` }
    },
  ),
  action(
    {
      name: 'read_base',
      kit: {},
      panel: 'opens',
      says: 'The tables with their fields and views, and the forms, pages (as "dashboards") and workflows. Not the records. Pass revision on to edit_base.',
      reads: true,
      method: 'GET',
      path: '/bases/:base',
    },
    { base },
    async ({ bases, forms, origin }, actor, { base }) => {
      const now = await bases.open(actor, base),
        kept = await forms.passwords(actor, base)
      if (isRefusal(now)) return now
      if (isRefusal(kept)) return kept
      const described = describeBase(now.base),
        locked = new Set(kept.map(({ form }) => form))
      return {
        title: await bases.title(base),
        yourRole: now.role,
        mayEdit: actor.mayEdit && (now.role === 'editor' || now.role === 'owner'),
        ...(now.limited
          ? { notAll: 'Only a part of this base is open to you. You change its records, not how it is built' }
          : {}),
        revision: now.revision,
        ...described,
        forms: described.forms.map((form) => ({
          ...form,
          address: `${origin}/#form/${base}/${form.id}`,
          /** The one that other sites can show in a frame. */
          embedAddress: `${origin}/form/${base}/${form.id}`,
          hasPassword: locked.has(form.id),
        })),
      }
    },
  ),
  action(
    {
      name: 'export_base',
      says: 'The whole base as a file for import_base. Without comments, names of people and the addresses workflows send to.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/file',
    },
    { base },
    async ({ bases }, actor, { base }) => {
      const now = await bases.open(actor, base)
      if (isRefusal(now)) return now
      return now.limited
        ? refuse('not_allowed', 'Not all of this base is open to you, so you cannot export it. Ask an owner')
        : { file: fileOfBase(await bases.title(base), now.base) }
    },
  ),
  action(
    {
      name: 'import_base',
      says: 'Make a new base from a file of export_base. Its forms are closed and its workflows are off.',
      reads: false,
      method: 'POST',
      path: '/bases/import',
    },
    {
      file: Schema.Record(Schema.String, Schema.Unknown).annotate({ description: '"file" of export_base' }),
      title: Schema.optional(title),
    },
    async ({ bases, origin }, actor, { file, title }) => {
      const made = await bases.createFrom(actor, file, { title })
      return isRefusal(made) ? made : { base: made, revision: 0, address: `${origin}/#${made}` }
    },
  ),
  action(
    {
      name: 'undo_change',
      kit: {},
      says: 'Take back one change of this person or their agents. It is refused if others have built on it.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/undo',
    },
    { base, change: Schema.String.annotate({ description: 'The ID of a change, h_...' }), changeId },
    async ({ bases }, actor, { base, change, changeId }) => {
      const undone = await bases.undo(actor, base, {
        undoes: change,
        session: sessionOf(actor),
        changeId: changeId ?? newId(''),
      })
      return isRefusal(undone) ? undone : { revision: undone.revision, change: undone.id }
    },
  ),
  action(
    {
      name: 'restore_version',
      says: 'Put the whole base back as it was at a revision, also what other people changed since. Ask the person first. To take back one change, use undo_change. This is one new change, so undo_change can take it back.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/restore',
    },
    { base, revision: revision.annotate({ description: 'From base_history. What this change did stays' }), changeId },
    async ({ bases }, actor, { base, revision, changeId }) => {
      const change = await bases.restore(actor, base, revision, changeId ?? newId(''))
      return isRefusal(change) ? change : { revision: change.revision, change: change.id }
    },
  ),
  action(
    {
      name: 'base_history',
      kit: {},
      says: 'Who changed what, newest first.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/history',
    },
    { base, before: Schema.optional(revision).annotate({ description: 'Only changes before this revision' }) },
    async ({ bases }, actor, { base, before }) => {
      const changes = await bases.history(actor, base, before)
      return isRefusal(changes) ? changes : { changes }
    },
  ),
  action(
    {
      name: 'read_trash',
      says: 'Tables, records, fields and views that were deleted in the last 30 days, with who and when. Pass item on to bring_back.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/trash',
    },
    {
      base,
      after: int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(withDefault(0)),
      limit: whole(1, 1_000).pipe(withDefault(100)),
    },
    ({ bases }, actor, { base, after, limit }) => bases.trash(actor, base, after, limit),
  ),
  action(
    {
      name: 'bring_back',
      says: 'Put things from the trash back where they were, with their values and links. The reply says what is missing because it is gone itself.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/trash',
    },
    { base, items: trashItems.annotate({ description: 'From read_trash' }), changeId },
    async ({ bases }, actor, { base, items, changeId }) => {
      const back = await bases.bringBackFromTrash(actor, base, {
        items,
        changeId: changeId ?? newId(''),
        session: sessionOf(actor),
      })
      return isRefusal(back) ? back : { revision: back.change.revision, change: back.change.id, missing: back.missing }
    },
  ),
] as const
