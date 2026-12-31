/** Records: finding, counting, comparing and replacing. */
import {
  canReplace,
  describeRecords,
  duplicates,
  type Field,
  fieldsOf,
  find,
  findRecords,
  hows,
  isRefusal,
  mayChange,
  type Refusal,
  refuse,
  replaced,
  replacingEdits,
  sortInput,
  summary,
  type Table,
} from '@agent-tables/engine'
import { z } from 'zod'
import { action } from '../action.ts'
import type { OpenBase } from '../bases.ts'
import { ask, base, changeId, record, revision } from './inputs.ts'
import { save } from './saving.ts'

function fieldsNamed(table: Table, names: readonly string[]): readonly Field[] | Refusal {
  const fields: Field[] = []
  for (const name of names) {
    const field = find('field', table.fields, name)
    if (isRefusal(field)) return field
    fields.push(field)
  }
  return fields
}
const replacing = {
  ...ask,
  fields: z
    .array(z.string())
    .min(1)
    .max(200)
    .optional()
    .describe('Only these. All text, numbers, dates and choices if left out'),
  find: z.string().min(1).max(1_000),
  replace: z.string().max(10_000),
  matchCase: z.boolean().default(false),
  whole: z.boolean().default(false).describe('Only cells that hold nothing else'),
}
function wouldReplace(
  now: OpenBase,
  { base: _base, fields: names, ...asked }: z.output<z.ZodObject<typeof replacing>>,
) {
  const found = findRecords(now.base, asked)
  if (isRefusal(found)) return found
  const { table, rows } = found,
    fields =
      names === undefined
        ? fieldsOf(table).filter((field) => canReplace(field) && mayChange(now.base, table, field, now.role))
        : fieldsNamed(table, names)
  if (isRefusal(fields)) return fields
  const wrong = fields.find((field) => !canReplace(field))
  if (wrong !== undefined) return refuse('invalid', `${wrong.name} holds no text to replace`)
  return { table, revision: now.revision, all: replaced(now.base, table, rows, fields, asked) }
}

export const recordActions = [
  action(
    {
      name: 'read_record',
      kit: { reference: ['base', 'table', 'record'] },
      says: 'Open a single visible record by stable table and record IDs. Use read_records to find them.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/records/:table/:record',
    },
    { base, table: z.string().min(1), record: z.string().min(1) },
    async ({ bases }, actor, { base, table, record }) => {
      const now = await bases.open(actor, base)
      if (isRefusal(now)) return now
      if (!Object.hasOwn(now.base.tables, table)) return refuse('not_there', 'Record unavailable')
      const found = describeRecords(now.base, { table, ids: [record] }, 0, 1)
      if (isRefusal(found) || !found.records.length) return refuse('not_there', 'Record unavailable')
      return { base, table, revision: now.revision, record: found.records[0] }
    },
  ),
  action(
    {
      name: 'read_records',
      kit: {},
      says: 'Records of a table, found by view, filter, search or ID. Blank fields are left out.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/records',
    },
    {
      ...ask,
      sorts: z.array(sortInput).max(10).optional(),
      ids: z.array(z.string()).max(1_000).optional(),
      fields: z.array(z.string()).max(200).optional().describe('Only these fields'),
      after: z.int().nonnegative().default(0).describe('How many records to skip: "next" of the reply before'),
      limit: z.int().min(1).max(1_000).default(100),
    },
    async ({ bases }, actor, { base, after, limit, ...asked }) => {
      const now = await bases.open(actor, base)
      if (isRefusal(now)) return now
      const found = describeRecords(now.base, asked, after, limit)
      return isRefusal(found) ? found : { revision: now.revision, ...found }
    },
  ),
  action(
    {
      name: 'summarize_records',
      kit: {},
      says: 'Count records or take the sum, average, min or max of a field, whole or split by another field.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/summary',
    },
    {
      ...ask,
      by: z.string().optional().describe('The field to split by'),
      measure: z
        .strictObject({ how: z.enum(hows).exclude(['list']), field: z.string().optional() })
        .optional()
        .describe('Counts if left out'),
    },
    async ({ bases }, actor, { base, ...asked }) => {
      const now = await bases.open(actor, base)
      return isRefusal(now) ? now : summary(now.base, asked as Parameters<typeof summary>[1])
    },
  ),
  action(
    {
      name: 'record_history',
      kit: {},
      says: 'Who changed which field of one record, from what to what, newest first. For a link it gives what was taken out and what was put in.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/record-history',
    },
    {
      base,
      table: ask.table,
      record,
      before: revision.optional().describe('Only changes before this revision: "next" of the reply before'),
      limit: z.int().min(1).max(200).default(50),
    },
    ({ bases }, actor, { base, ...asked }) => bases.recordHistory(actor, base, asked),
  ),
  action(
    {
      name: 'find_duplicates',
      kit: {},
      says: 'Groups of records with the same values in all of the fields you name. Make one of each group with the edit mergeRecords.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/duplicates',
    },
    {
      ...ask,
      fields: z.array(z.string()).min(1).max(10),
      loose: z.boolean().default(false).describe('Leave out case and spaces'),
      after: z.int().nonnegative().default(0).describe('How many groups to skip: "next" of the reply before'),
      limit: z.int().min(1).max(500).default(50),
    },
    async ({ bases }, actor, { base, fields: names, loose, after, limit, ...asked }) => {
      const now = await bases.open(actor, base)
      if (isRefusal(now)) return now
      const found = findRecords(now.base, asked)
      if (isRefusal(found)) return found
      const fields = fieldsNamed(found.table, names)
      if (isRefusal(fields)) return fields
      const all = duplicates(now.base, found.table, found.rows, fields, loose)
      return {
        revision: now.revision,
        groups: all.slice(after, after + limit).map((group) => group.map(({ id }) => id)),
        count: all.length,
        ...(after + limit < all.length ? { next: after + limit } : {}),
      }
    },
  ),
  action(
    {
      name: 'preview_replace',
      says: 'What replace_text would change, without changing it. Cells with a problem would stay as they are.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/replace',
    },
    { ...replacing, after: z.int().nonnegative().default(0), limit: z.int().min(1).max(1_000).default(100) },
    async ({ bases }, actor, { after, limit, ...asked }) => {
      const now = await bases.open(actor, asked.base)
      if (isRefusal(now)) return now
      const found = wouldReplace(now, asked)
      if (isRefusal(found)) return found
      const { table, revision, all } = found
      return {
        revision,
        changes: all
          .slice(after, after + limit)
          .map(({ value: _value, field, ...one }) => ({ ...one, field: table.fields[field]?.name })),
        count: all.length,
        ...(after + limit < all.length ? { next: after + limit } : {}),
      }
    },
  ),
  action(
    {
      name: 'replace_text',
      says: 'Find text in the records of a table, a view or a filter, and replace it. Look at preview_replace first.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/replace',
    },
    { ...replacing, revision: revision.describe('From preview_replace'), changeId },
    async ({ bases }, actor, { revision, changeId, ...asked }) => {
      const now = await bases.open(actor, asked.base, 'editor')
      if (isRefusal(now)) return now
      const found = wouldReplace(now, asked)
      if (isRefusal(found)) return found
      const edits = replacingEdits(found.table.id, found.all)
      const says = `Replace "${asked.find.slice(0, 80)}" with "${asked.replace.slice(0, 80)}"`
      // Text that was replaced is not found again, so when this is sent twice, only the change tells what it did.
      const done = await save(bases, actor, asked.base, revision, edits, says, changeId, undefined, ({ puts }) => ({
        replaced: puts.filter(({ at }) => at.split('/')[4] === 'values').length,
        left: found.all.filter(({ problem }) => problem !== undefined).length,
      }))
      return isRefusal(done) && edits.length === 0 ? refuse('no_change', 'There is nothing to replace') : done
    },
  ),
] as const
