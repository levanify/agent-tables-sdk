/** Records: finding, counting, comparing and replacing. */
import {
  canReplace,
  describeRecords,
  duplicates,
  fieldsOf,
  find,
  findRecords,
  hows,
  isRefusal,
  mayChange,
  replaced,
  replacingEdits,
  sortInput,
  summary,
  type Table,
} from '@agent-tables/engine'
import { int, list, text, whole, withDefault, without } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { isRefused, NoChange, orRefuse, refuse } from '../data/refusals.ts'
import { Bases, type OpenBase } from '../services/bases.ts'
import { act } from './action.ts'
import { ask, base, changeId, record, revision } from './inputs.ts'
import { saveAs } from './saving.ts'
import { about, optional, row, saved } from './shapes.ts'

const fieldsNamed = (table: Table, names: readonly string[]) =>
  Effect.forEach(names, (name) => orRefuse(find('field', table.fields, name)), { concurrency: 1 })
const after = int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(withDefault(0))
const page = { count: int, next: optional(int) }

const replacing = {
  ...ask,
  fields: Schema.optional(list(Schema.String, 200, 1)).annotate({
    description: 'Only these. All text, numbers, dates and choices if left out',
  }),
  find: text(1_000, 1),
  replace: text(10_000),
  matchCase: Schema.Boolean.pipe(withDefault(false)),
  whole: Schema.Boolean.pipe(withDefault(false)).annotate({ description: 'Only cells that hold nothing else' }),
}
const wouldReplace = Effect.fnUntraced(function* (
  now: OpenBase,
  { base: _base, fields: names, ...asked }: Schema.Struct.Type<typeof replacing>,
) {
  const { table, rows } = yield* orRefuse(findRecords(now.base, asked))
  const fields =
    names === undefined
      ? fieldsOf(table).filter((field) => canReplace(field) && mayChange(now.base, table, field, now.role))
      : yield* fieldsNamed(table, names)
  const wrong = fields.find((field) => !canReplace(field))
  if (wrong !== undefined) return yield* refuse('invalid', `${wrong.name} holds no text to replace`)
  return { table, revision: now.revision, all: replaced(now.base, table, rows, fields, asked) }
})

export const recordActions = [
  act({
    name: 'read_record',
    description: 'Open a single visible record by stable table and record IDs. Use read_records to find them.',
    scope: 'read',
    path: '/bases/:base/records/:table/:record',
    kit: { reference: ['base', 'table', 'record'] },
    input: {
      base,
      table: Schema.String.check(Schema.isMinCodePoints(1)),
      record: Schema.String.check(Schema.isMinCodePoints(1)),
    },
    answer: Schema.Struct({ base: Schema.String, table: Schema.String, revision: int, record: row }),
    run: Effect.fnUntraced(function* ({ base, table, record }, actor) {
      const now = yield* (yield* Bases).open(actor, base)
      const unavailable = refuse('not_there', 'Record unavailable')
      if (!Object.hasOwn(now.base.tables, table)) return yield* unavailable
      const described = describeRecords(now.base, { table, ids: [record] }, 0, 1)
      if (isRefusal(described)) return yield* unavailable
      const [found] = described.records
      return found === undefined ? yield* unavailable : { base, table, revision: now.revision, record: found }
    }),
  }),
  act({
    name: 'read_records',
    description: 'Records of a table, found by view, filter, search or ID. Blank fields are left out.',
    scope: 'read',
    path: '/bases/:base/records',
    kit: {},
    input: {
      ...ask,
      sorts: Schema.optional(list(sortInput, 10)),
      ids: Schema.optional(list(Schema.String, 1_000)),
      fields: Schema.optional(list(Schema.String, 200)).annotate({ description: 'Only these fields' }),
      after: after.annotate({ description: 'How many records to skip: "next" of the reply before' }),
      limit: whole(1, 1_000).pipe(withDefault(100)),
    },
    answer: Schema.Struct({ revision: int, records: Schema.Array(row), ...page }),
    run: Effect.fnUntraced(function* ({ base, after, limit, ...asked }, actor) {
      const now = yield* (yield* Bases).open(actor, base)
      return { revision: now.revision, ...(yield* orRefuse(describeRecords(now.base, asked, after, limit))) }
    }),
  }),
  act({
    name: 'summarize_records',
    description: 'Count records or take the sum, average, min or max of a field, whole or split by another field.',
    scope: 'read',
    path: '/bases/:base/summary',
    kit: {},
    input: {
      ...ask,
      by: Schema.optional(Schema.String).annotate({ description: 'The field to split by' }),
      measure: Schema.optional(
        Schema.Struct({ how: Schema.Literals(without(hows, ['list'])), field: Schema.optional(Schema.String) }),
      ).annotate({ description: 'Counts if left out' }),
    },
    answer: Schema.Struct({
      records: int,
      value: Schema.Unknown,
      // Beside these, each has its value of the field that it is split by, under the name of that field.
      groups: optional(Schema.Array(about({}))),
    }),
    run: Effect.fnUntraced(function* ({ base, measure, ...asked }, actor) {
      const now = yield* (yield* Bases).open(actor, base)
      const { field, how } = measure ?? { how: 'count' as const }
      return yield* orRefuse(
        summary(now.base, { ...asked, measure: { how, ...(field === undefined ? {} : { field }) } }),
      )
    }),
  }),
  act({
    name: 'record_history',
    description:
      'Who changed which field of one record, from what to what, newest first. For a link it gives what was taken out and what was put in.',
    scope: 'read',
    path: '/bases/:base/record-history',
    kit: {},
    input: {
      base,
      table: ask.table,
      record,
      before: Schema.optional(revision).annotate({
        description: 'Only changes before this revision: "next" of the reply before',
      }),
      limit: whole(1, 200).pipe(withDefault(50)),
    },
    answer: Schema.Struct({
      changes: Schema.Array(
        Schema.Struct({
          ...{ id: Schema.String, revision: int, at: Schema.String, by: Schema.String, byName: Schema.String },
          via: Schema.Literals(['web', 'agent', 'form', 'workflow', 'ai', 'sync']),
          ...{ says: Schema.String, what: Schema.Literals(['added', 'changed', 'deleted']) },
          fields: Schema.Array(Schema.Struct({ field: Schema.String, before: Schema.String, after: Schema.String })),
        }),
      ),
      next: optional(int),
    }),
    run: Effect.fnUntraced(function* ({ base, ...asked }, actor) {
      return yield* (yield* Bases).recordHistory(actor, base, asked)
    }),
  }),
  act({
    name: 'find_duplicates',
    description:
      'Groups of records with the same values in all of the fields you name. Make one of each group with the edit mergeRecords.',
    scope: 'read',
    path: '/bases/:base/duplicates',
    kit: {},
    input: {
      ...ask,
      fields: list(Schema.String, 10, 1),
      loose: Schema.Boolean.pipe(withDefault(false)).annotate({ description: 'Leave out case and spaces' }),
      after: after.annotate({ description: 'How many groups to skip: "next" of the reply before' }),
      limit: whole(1, 500).pipe(withDefault(50)),
    },
    answer: Schema.Struct({ revision: int, groups: Schema.Array(Schema.Array(Schema.String)), ...page }),
    run: Effect.fnUntraced(function* ({ base, fields: names, loose, after, limit, ...asked }, actor) {
      const now = yield* (yield* Bases).open(actor, base),
        { table, rows } = yield* orRefuse(findRecords(now.base, asked)),
        fields = yield* fieldsNamed(table, names),
        all = duplicates(now.base, table, rows, fields, loose)
      return {
        revision: now.revision,
        groups: all.slice(after, after + limit).map((group) => group.map(({ id }) => id)),
        count: all.length,
        ...(after + limit < all.length ? { next: after + limit } : {}),
      }
    }),
  }),
  act({
    name: 'preview_replace',
    description: 'What replace_text would change, without changing it. Cells with a problem would stay as they are.',
    scope: 'read',
    path: '/bases/:base/replace',
    input: { ...replacing, after, limit: whole(1, 1_000).pipe(withDefault(100)) },
    answer: Schema.Struct({
      revision: int,
      changes: Schema.Array(
        Schema.Struct({
          ...{ record: Schema.String, before: Schema.String, after: Schema.String, problem: optional(Schema.String) },
          field: optional(Schema.String),
        }),
      ),
      ...page,
    }),
    run: Effect.fnUntraced(function* ({ after, limit, ...asked }, actor) {
      const now = yield* (yield* Bases).open(actor, asked.base),
        { table, revision, all } = yield* wouldReplace(now, asked)
      return {
        revision,
        changes: all
          .slice(after, after + limit)
          .map(({ value: _value, field, ...one }) => ({ ...one, field: table.fields[field]?.name })),
        count: all.length,
        ...(after + limit < all.length ? { next: after + limit } : {}),
      }
    }),
  }),
  act({
    name: 'replace_text',
    description:
      'Find text in the records of a table, a view or a filter, and replace it. Look at preview_replace first.',
    scope: 'write',
    path: '/bases/:base/replace',
    input: { ...replacing, revision: revision.annotate({ description: 'From preview_replace' }), changeId },
    answer: Schema.Struct({ ...saved, replaced: int, left: int }),
    run: Effect.fnUntraced(function* ({ revision, changeId, ...asked }, actor) {
      const now = yield* (yield* Bases).open(actor, asked.base, 'editor'),
        found = yield* wouldReplace(now, asked),
        edits = replacingEdits(found.table.id, found.all),
        says = `Replace "${asked.find.slice(0, 80)}" with "${asked.replace.slice(0, 80)}"`
      const [said, { puts }] = yield* saveAs(actor, asked.base, { revision, edits, says, changeId }).pipe(
        Effect.catchIf(
          (error) => edits.length === 0 && isRefused(error),
          () => Effect.fail(new NoChange({ message: 'There is nothing to replace' })),
        ),
      )
      // Text that was replaced is not found again, so when this is sent twice, only the change tells what it did.
      return {
        ...said,
        replaced: puts.filter(({ at }) => at.split('/')[4] === 'values').length,
        left: found.all.filter(({ problem }) => problem !== undefined).length,
      }
    }),
  }),
] as const
