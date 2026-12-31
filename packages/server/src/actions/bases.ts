/** Bases themselves, their history and their trash. */

import { reply } from '@agent-kit/product/effect'
import { describeBase, fileOfBase, roles } from '@agent-tables/engine'
import { int, trimmedText, whole, withDefault } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { trashItems } from '../bases.ts'
import { refuse } from '../data/refusals.ts'
import { Forms } from '../moving.ts'
import { newId } from '../rules/tokens.ts'
import { Bases } from '../services/bases.ts'
import { Catalog } from '../services/catalog.ts'
import { Changes } from '../services/changes.ts'
import { act } from './action.ts'
import { base, changeId, revision, title } from './inputs.ts'
import { sessionOf } from './saving.ts'
import { about, changed, named, newBase, optional, part, parts } from './shapes.ts'
import { Site } from './site.ts'

/** A new base, with the address that people open. */
const made = Effect.fnUntraced(function* (base: string) {
  const { origin } = yield* Site
  return { base, revision: 0, address: `${origin}/#${base}` }
})
const listed = Schema.Struct({
  ...{ id: Schema.String, title: Schema.String, updated: Schema.String, revision: int, role: Schema.Literals(roles) },
  address: Schema.String,
})
/** Kit shows at most so many. */
const mostAtHome = 30
const described = about({
  ...{
    title: Schema.String,
    yourRole: Schema.Literals(roles),
    mayEdit: Schema.Boolean,
    notAll: optional(Schema.String),
  },
  ...{ revision: int, people: optional(Schema.Array(named)), timeZone: optional(Schema.String), tables: parts },
  forms: Schema.Array(
    about({ id: Schema.String, address: Schema.String, embedAddress: Schema.String, hasPassword: Schema.Boolean }),
  ),
  ...{ app: optional(Schema.Unknown), dashboards: parts, workflows: parts },
})
const past = Schema.Struct({
  ...{ id: Schema.String, revision: int, by: Schema.String, byName: Schema.String },
  via: Schema.Literals(['web', 'agent', 'form', 'workflow', 'ai', 'sync']),
  ...{ at: Schema.String, undoes: optional(Schema.String), says: Schema.String },
})
const inTrash = Schema.Struct({
  item: Schema.String,
  kind: Schema.Literals(['table', 'record', 'field', 'view']),
  name: Schema.String,
  table: optional(Schema.String),
  byName: Schema.String,
  at: Schema.String,
})

export const baseActions = [
  act({
    name: 'list_bases',
    description:
      'The bases this person can open, newest change first. With a text, only those that have it in their title.',
    scope: 'read',
    path: '/bases',
    kit: { home: 'text' },
    input: { text: Schema.optional(trimmedText(200, 1)) },
    answer: Schema.Struct({ bases: Schema.Array(listed) }),
    errors: [],
    run: Effect.fnUntraced(function* ({ text = '' }, actor) {
      const { origin } = yield* Site
      const bases = (yield* (yield* Bases).list(actor))
        .filter(({ title }) => title.toLowerCase().includes(text.toLowerCase()))
        .map((one) => ({ ...one, address: `${origin}/#${one.id}` }))
      const items = bases.slice(0, mostAtHome).map(({ id, title, updated }) => ({
        ...{ id, title, type: 'base', at: updated },
        open: { tool: 'read_base', arguments: { base: id } },
      }))
      return reply({ bases }, { items })
    }),
  }),
  act({
    name: 'create_base',
    description: 'Make an empty base. Only this person can open it until they share it.',
    scope: 'write',
    path: '/bases',
    kit: {},
    input: { title },
    answer: newBase,
    run: Effect.fnUntraced(function* ({ title }, actor) {
      return yield* made(yield* (yield* Catalog).create(actor, title))
    }),
  }),
  act({
    name: 'rename_base',
    description: 'Give a base another name. Everybody in it sees the new one.',
    scope: 'write',
    path: '/bases/:base/rename',
    input: { base, title },
    answer: Schema.Struct({ base: Schema.String, title: Schema.String }),
    run: Effect.fnUntraced(function* ({ base, title }, actor) {
      yield* (yield* Catalog).rename(actor, base, title)
      return { base, title }
    }),
  }),
  act({
    name: 'duplicate_base',
    description:
      'Make a copy of a base with its records and files. Only this person can open the copy. It has no comments, its forms are closed, its workflows are off and nothing fills its tables from elsewhere.',
    scope: 'write',
    path: '/bases/:base/duplicate',
    input: { base, title: title.annotate({ description: 'The name of the copy' }) },
    answer: newBase,
    run: Effect.fnUntraced(function* ({ base, title }, actor) {
      return yield* made(yield* (yield* Catalog).duplicate(actor, base, title))
    }),
  }),
  act({
    name: 'read_base',
    description:
      'The tables with their fields and views, and the forms, pages (as "dashboards") and workflows. Not the records. Pass revision on to edit_base.',
    scope: 'read',
    path: '/bases/:base',
    kit: {},
    opensPanel: true,
    input: { base },
    answer: described,
    run: Effect.fnUntraced(function* ({ base }, actor) {
      const { origin } = yield* Site,
        bases = yield* Bases
      const now = yield* bases.open(actor, base),
        locked = new Set((yield* (yield* Forms).passwords(actor, base)).map(({ form }) => form)),
        parts = describeBase(now.base)
      return {
        title: yield* bases.title(base),
        yourRole: now.role,
        mayEdit: actor.mayEdit && (now.role === 'editor' || now.role === 'owner'),
        ...(now.limited
          ? { notAll: 'Only a part of this base is open to you. You change its records, not how it is built' }
          : {}),
        revision: now.revision,
        ...parts,
        forms: parts.forms.map((form) => ({
          ...form,
          address: `${origin}/#form/${base}/${form.id}`,
          /** The one that other sites can show in a frame. */
          embedAddress: `${origin}/form/${base}/${form.id}`,
          hasPassword: locked.has(form.id),
        })),
      }
    }),
  }),
  act({
    name: 'export_base',
    description:
      'The whole base as a file for import_base. Without comments, names of people and the addresses workflows send to.',
    scope: 'read',
    path: '/bases/:base/file',
    input: { base },
    answer: Schema.Struct({
      file: Schema.Struct({ kind: Schema.String, version: int, title: Schema.String, base: part }),
    }),
    run: Effect.fnUntraced(function* ({ base }, actor) {
      const bases = yield* Bases,
        now = yield* bases.open(actor, base)
      if (now.limited)
        return yield* refuse(
          'not_allowed',
          'Not all of this base is open to you, so you cannot export it. Ask an owner',
        )
      return { file: fileOfBase(yield* bases.title(base), now.base) }
    }),
  }),
  act({
    name: 'import_base',
    description: 'Make a new base from a file of export_base. Its forms are closed and its workflows are off.',
    scope: 'write',
    path: '/bases/import',
    input: {
      file: Schema.Record(Schema.String, Schema.Unknown).annotate({ description: '"file" of export_base' }),
      title: Schema.optional(title),
    },
    answer: newBase,
    run: Effect.fnUntraced(function* ({ file, title }, actor) {
      return yield* made(yield* (yield* Catalog).createFrom(actor, file, { title }))
    }),
  }),
  act({
    name: 'undo_change',
    description: 'Take back one change of this person or their agents. It is refused if others have built on it.',
    scope: 'write',
    path: '/bases/:base/undo',
    kit: {},
    input: { base, change: Schema.String.annotate({ description: 'The ID of a change, h_...' }), changeId },
    answer: Schema.Struct(changed),
    run: Effect.fnUntraced(function* ({ base, change, changeId }, actor) {
      const undone = yield* (yield* Changes).undo(actor, base, {
        undoes: change,
        session: sessionOf(actor),
        changeId: changeId ?? newId(''),
      })
      return { revision: undone.revision, change: undone.id }
    }),
  }),
  act({
    name: 'restore_version',
    description:
      'Put the whole base back as it was at a revision, also what other people changed since. Ask the person first. To take back one change, use undo_change. This is one new change, so undo_change can take it back.',
    scope: 'write',
    path: '/bases/:base/restore',
    input: {
      base,
      revision: revision.annotate({ description: 'From base_history. What this change did stays' }),
      changeId,
    },
    answer: Schema.Struct(changed),
    run: Effect.fnUntraced(function* ({ base, revision, changeId }, actor) {
      const change = yield* (yield* Changes).restore(actor, base, revision, changeId ?? newId(''))
      return { revision: change.revision, change: change.id }
    }),
  }),
  act({
    name: 'base_history',
    description: 'Who changed what, newest first.',
    scope: 'read',
    path: '/bases/:base/history',
    kit: {},
    input: { base, before: Schema.optional(revision).annotate({ description: 'Only changes before this revision' }) },
    answer: Schema.Struct({ changes: Schema.Array(past) }),
    run: Effect.fnUntraced(function* ({ base, before }, actor) {
      return { changes: yield* (yield* Bases).history(actor, base, before) }
    }),
  }),
  act({
    name: 'read_trash',
    description:
      'Tables, records, fields and views that were deleted in the last 30 days, with who and when. Pass item on to bring_back.',
    scope: 'read',
    path: '/bases/:base/trash',
    input: {
      base,
      after: int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(withDefault(0)),
      limit: whole(1, 1_000).pipe(withDefault(100)),
    },
    answer: Schema.Struct({ items: Schema.Array(inTrash), count: int, next: optional(int) }),
    run: Effect.fnUntraced(function* ({ base, after, limit }, actor) {
      return yield* (yield* Changes).trash(actor, base, after, limit)
    }),
  }),
  act({
    name: 'bring_back',
    description:
      'Put things from the trash back where they were, with their values and links. The reply says what is missing because it is gone itself.',
    scope: 'write',
    path: '/bases/:base/trash',
    input: { base, items: trashItems.annotate({ description: 'From read_trash' }), changeId },
    answer: Schema.Struct({ ...changed, missing: Schema.Array(Schema.String) }),
    run: Effect.fnUntraced(function* ({ base, items, changeId }, actor) {
      const { change, missing } = yield* (yield* Changes).bringBackFromTrash(actor, base, {
        items,
        changeId: changeId ?? newId(''),
        session: sessionOf(actor),
      })
      return { revision: change.revision, change: change.id, missing }
    }),
  }),
] as const
