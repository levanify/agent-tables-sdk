import {
  edits as allEdits,
  canReplace,
  describeBase,
  describeRecords,
  duplicates,
  type Field,
  fieldsOf,
  fileOfBase,
  filesIn,
  filesNamed,
  filterInput,
  find,
  findRecords,
  formulaFunctions,
  hows,
  inboxSettings,
  inboxText,
  isPicture,
  isRefusal,
  mayChange,
  packFile,
  patternLimit,
  peopleHere,
  pushesOthers,
  type RawEdit,
  type Refusal,
  refuse,
  replaced,
  replacingEdits,
  sizeText,
  sortInput,
  summary,
  type Table,
  tableFromCsv,
  threadsOf,
  unseenStay,
} from '@agent-tables/engine'
import { z } from 'zod'
import { type Action, action, fingerprint, type Result } from './action.ts'
import { type OpenBase, trashItems } from './bases.ts'
import { hookInput } from './change-hooks.ts'
import { connectionInput } from './connections.ts'
import { csvOf } from './csv.ts'
import { excelOf, planImport, tablesFromExcel } from './exchange.ts'
import { formPassword } from './forms.ts'
import type { Parts } from './http.ts'
import type { Actor } from './people.ts'
import { shareActions } from './share-actions.ts'
import { newId } from './tokens.ts'
import { placeOf } from './watches.ts'

const base = z.string().describe('The ID of a base, a_...')
const revision = z.int().nonnegative()
const title = z.string().trim().min(1).max(200)
const workflow = z.string().describe('The ID or name of a workflow')
const operationKey = z
  .string()
  .min(1)
  .max(128)
  .describe('One intent for this connection and base. Reuse only with identical inputs, including revision.')
const changeId = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .describe('Your own ID for this change. The same request sent twice with the same one happens once')
const ask = {
  base,
  table: z.string().describe('The ID or name of a table'),
  view: z.string().optional().describe('Only what this view shows, in its order'),
  filter: filterInput.optional(),
  search: z.string().max(200).optional().describe('Text to look for in any field'),
}
/** What fits into a request beside the rest of it, as base64 is a third longer. In bytes. */
const mostForAgents = 8_000_000
const record = z.string().describe('The ID of a record, r_...'),
  aiField = z.string().describe('The ID or name of a field that has "ai"')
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
function fieldsNamed(table: Table, names: readonly string[]): readonly Field[] | Refusal {
  const fields: Field[] = []
  for (const name of names) {
    const field = find('field', table.fields, name)
    if (isRefusal(field)) return field
    fields.push(field)
  }
  return fields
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
const excel = z.string().min(1).max(11_000_000).describe('An .xlsx file, its bytes in base64')
function connectionsOf(automation: Parts['automation'], actor: Actor, base: string): Result {
  const kept = automation.secrets(actor, base)
  return isRefusal(kept) ? kept : { connections: kept.connections }
}
/** Edits of one agent do not clash with each other, however far apart they are. */
const sessionOf = (actor: Actor) => `agent ${actor.person.id} ${actor.shownAs}`

export const actions: readonly Action[] = [
  action(
    {
      name: 'list_bases',
      kit: { home: 'text' },
      says: 'The bases this person can open, newest change first. With a text, only those that have it in their title.',
      reads: true,
      method: 'GET',
      path: '/bases',
    },
    { text: z.string().trim().min(1).max(200).optional() },
    ({ bases, origin }, actor, { text = '' }) => ({
      bases: bases
        .list(actor)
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
    ({ bases, origin }, actor, { title }) => {
      const made = bases.create(actor, title)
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
    ({ bases }, actor, { base, title }) => bases.rename(actor, base, title) ?? { base, title },
  ),
  action(
    {
      name: 'duplicate_base',
      says: 'Make a copy of a base with its records and files. Only this person can open the copy. It has no comments, its forms are closed, its workflows are off and nothing fills its tables from elsewhere.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/duplicate',
    },
    { base, title: title.describe('The name of the copy') },
    ({ bases, origin }, actor, { base, title }) => {
      const made = bases.duplicate(actor, base, title)
      return isRefusal(made) ? made : { base: made, revision: 0, address: `${origin}/#${made}` }
    },
  ),
  action(
    {
      name: 'read_base',
      kit: {},
      opensPanel: true,
      says: 'The tables with their fields and views, and the forms, pages (as "dashboards") and workflows. Not the records. Pass revision on to edit_base.',
      reads: true,
      method: 'GET',
      path: '/bases/:base',
    },
    { base },
    ({ bases, forms, origin }, actor, { base }) => {
      const now = bases.open(actor, base),
        kept = forms.passwords(actor, base)
      if (isRefusal(now)) return now
      if (isRefusal(kept)) return kept
      const described = describeBase(now.base),
        locked = new Set(kept.map(({ form }) => form))
      return {
        title: bases.title(base),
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
      name: 'read_record',
      kit: { reference: ['base', 'table', 'record'] },
      says: 'Open a single visible record by stable table and record IDs. Use read_records to find them.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/records/:table/:record',
    },
    { base, table: z.string().min(1), record: z.string().min(1) },
    ({ bases }, actor, { base, table, record }) => {
      const now = bases.open(actor, base)
      if (isRefusal(now)) return now
      if (!Object.hasOwn(now.base.tables, table)) return refuse('not_there', 'Record unavailable')
      const found = describeRecords(now.base, { table, ids: [record] }, 0, 1)
      if (isRefusal(found) || !found.records.length) return refuse('not_there', 'Record unavailable')
      return { base, table, revision: now.revision, record: found.records[0] }
    },
  ),
  action(
    {
      name: 'edit_outcome',
      kit: {},
      says: 'Check the outcome of your operationKey before retrying a lost edit_base reply.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/outcome',
    },
    { base, operationKey },
    ({ bases }, actor, { base, operationKey }) => bases.outcome(actor, base, fingerprint({ operationKey })),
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
    ({ bases }, actor, { base, after, limit, ...asked }) => {
      const now = bases.open(actor, base)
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
    ({ bases }, actor, { base, ...asked }) => {
      const now = bases.open(actor, base)
      return isRefusal(now) ? now : summary(now.base, asked as Parameters<typeof summary>[1])
    },
  ),
  action(
    {
      name: 'list_edits',
      kit: {},
      says: 'What edit_base can do, each with an example. Name some to get their exact input as JSON Schema.',
      reads: true,
      method: 'GET',
      path: '/edits',
    },
    { names: z.array(z.string()).max(40).optional() },
    (_parts, _actor, { names }) => {
      const unknown = (names ?? []).filter((name) => allEdits.every((edit) => edit.name !== name))
      if (unknown.length > 0 && unknown.length === names?.length)
        return refuse('not_there', `There is no edit ${unknown.join(' or ')}. Call this without names to see them all`)
      return {
        edits: allEdits
          .filter((edit) => names === undefined || names.includes(edit.name))
          .map((edit) => ({
            edit: edit.name,
            says: edit.says,
            example: { edit: edit.name, ...edit.example },
            ...(names === undefined
              ? {}
              : { input: z.toJSONSchema(edit.input, { io: 'input', unrepresentable: 'any', reused: 'ref' }) }),
          })),
        ...(unknown.length === 0 ? {} : { unknown }),
      }
    },
  ),
  action(
    {
      name: 'list_functions',
      kit: {},
      says: 'The functions a formula field can use, each with an example and what it gives. Fields go in braces: {Price}.',
      reads: true,
      method: 'GET',
      path: '/functions',
    },
    {},
    () => ({ functions: formulaFunctions, patterns: patternLimit }),
  ),
  action(
    {
      name: 'edit_base',
      kit: {},
      says: 'Make a batch of edits, completely or not at all. Each edit is an object with its name in edit and its input beside it, as list_edits shows: {"edit": "addRecords", "table": "Orders", "records": [{"values": {"Name": "Tea", "Amount": 12}}]}. Fields have a name and a kind. The reply has the new revision and the IDs that were made.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/edits',
    },
    {
      base,
      revision: revision.describe('From read_base, read_records, create_base or your last edit_base'),
      edits: z
        .array(z.looseObject({ edit: z.string().max(60) }))
        .min(1)
        .max(1_000),
      says: z.string().trim().min(1).max(300).describe('What you did, in a few words. People see it in the history'),
      changeId,
      operationKey: operationKey.optional(),
    },
    ({ bases }, actor, args) => {
      const { base, revision, edits, says, changeId, operationKey } = args
      const operation =
        operationKey === undefined
          ? undefined
          : { intent: fingerprint({ operationKey }), fingerprint: fingerprint(args) }
      return save(bases, actor, base, revision, edits, says, operation ? undefined : changeId, operation)
    },
  ),
  action(
    {
      name: 'import_csv',
      kit: {},
      says: 'Make a table from CSV text with headings in the first line. The kinds of the fields are guessed. To add rows to a table that is there, use addRecords in edit_base.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/import',
    },
    { base, name: title.describe('The name of the new table'), csv: z.string().min(1).max(10_000_000), changeId },
    ({ bases }, actor, { base, name, csv, changeId }) => {
      const now = bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const edits = tableFromCsv(name, newId('t_'), csv)
      return isRefusal(edits) ? edits : save(bases, actor, base, now.revision, edits, `Import ${name}`, changeId)
    },
  ),
  action(
    {
      name: 'export_csv',
      kit: {},
      says: 'A table as CSV text, whole or as one view shows it.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/csv',
    },
    { base, table: ask.table, view: ask.view },
    ({ bases }, actor, { base, table, view }) => {
      const now = bases.open(actor, base)
      if (isRefusal(now)) return now
      const csv = csvOf(now.base, table, view)
      return isRefusal(csv) ? csv : { csv }
    },
  ),
  action(
    {
      name: 'add_file',
      kit: {},
      says: 'Add a file to a files field of a record, after the files it has. To rename, reorder, copy or remove files, write the list of a field with edit_base, each file as read_records gave it.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/files',
    },
    {
      base,
      table: ask.table,
      record: z.string().describe('The ID of a record, r_...'),
      field: z.string().describe('The ID or name of a files field'),
      name: z.string().min(1).max(300).describe('What the file is called, such as contract.pdf'),
      content: z
        .string()
        .min(1)
        .describe(`The content as base64, at most ${sizeText(mostForAgents)} of it`),
      changeId,
    },
    ({ bases }, actor, { base, table: tableName, record, field: fieldName, name, content, changeId }) => {
      const now = bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const table = find('table', now.base.tables, tableName)
      if (isRefusal(table)) return table
      const field = find('field', table.fields, fieldName),
        row = table.records[record]
      if (isRefusal(field)) return field
      if (field.kind !== 'files') return refuse('invalid', `${field.name} does not hold files`)
      if (row === undefined) return refuse('not_there', `There is no record ${record} in ${table.name}`)
      const bytes = bytesIn(content)
      if (isRefusal(bytes)) return bytes
      const file = bases.addFile(actor, base, name, bytes)
      if (isRefusal(file)) return file
      const files = [...filesIn(row.values[field.id]), file].map(packFile),
        edits = [{ edit: 'setValues', table: table.id, records: [{ id: record, values: { [field.id]: files } }] }]
      const change = bases.edit(actor, base, {
        changeId: changeId ?? newId(''),
        says: `Add the file ${file.name}`.slice(0, 300),
        edits,
        baseRevision: now.revision,
        session: sessionOf(actor),
      })
      // Sent a second time, the change is the one from before, with the file it added then.
      return isRefusal(change)
        ? change
        : {
            revision: change.revision,
            change: change.id,
            file: filesNamed(change.puts.map(({ after }) => after)).at(-1),
          }
    },
  ),
  action(
    {
      name: 'import_excel',
      says: 'Make a table from each sheet of an .xlsx file, with headings in the first row. Formulas come in as their last result.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/import-excel',
    },
    { base, excel, sheet: z.string().optional().describe('Only the sheet with this name'), changeId },
    async ({ bases }, actor, { base, excel, sheet, changeId }) => {
      const now = bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const edits = await tablesFromExcel(now.base, excel, sheet)
      return isRefusal(edits) ? edits : save(bases, actor, base, now.revision, edits, 'Import from Excel', changeId)
    },
  ),
  action(
    {
      name: 'import_records',
      says: 'Bring rows of CSV or Excel into a table that is there already: add them, or change the records that match. Look first with preview.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/import-records',
    },
    {
      base,
      table: ask.table,
      csv: z.string().min(1).max(10_000_000).optional().describe('Text with headings in the first line'),
      excel: excel.optional(),
      sheet: z.string().optional().describe('The sheet to take, if the Excel file has several'),
      columns: z
        .record(z.string(), z.string().nullable())
        .optional()
        .describe(
          'Headings and the field each goes to. Null leaves one out. The others go to the field of the same name',
        ),
      match: z
        .string()
        .optional()
        .describe(
          'A field. A row whose value in it is in the table already changes that record, and blanks leave it as it is',
        ),
      preview: z.boolean().default(false).describe('Say what would happen, and change nothing'),
      changeId,
    },
    async ({ bases }, actor, { base, preview, changeId, ...asked }) => {
      const now = bases.open(actor, base, preview ? 'viewer' : 'editor')
      if (isRefusal(now)) return now
      const planned = await planImport(now.base, asked)
      if (isRefusal(planned)) return planned
      const { edits, problems, ...counts } = planned.plan,
        said = { ...counts, leftOut: planned.leftOut, problems: problems.slice(0, 50), problemCount: problems.length }
      if (preview || edits.length === 0) return said
      const saved = save(bases, actor, base, now.revision, edits, `Import into ${asked.table}`.slice(0, 300), changeId)
      return isRefusal(saved) ? saved : { ...said, ...saved }
    },
  ),
  action(
    {
      name: 'read_file',
      kit: {},
      says: 'The content of a file that read_records shows: as text if it is text, else as base64.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/files/:file',
    },
    { base, file: z.string().describe('The ID of a file, x_...') },
    ({ bases }, actor, { base, file: id }) => {
      const kept = bases.readFile(actor, base, id)
      if (isRefusal(kept)) return kept
      const { file } = kept
      if (file.size > mostForAgents)
        return refuse('too_large', `${file.name} is larger than ${sizeText(mostForAgents)}. A person can download it`)
      const content = kept.content(),
        text = isPicture(file) ? undefined : textIn(content)
      return { file, ...(text === undefined ? { content: Buffer.from(content).toString('base64') } : { text }) }
    },
  ),
  action(
    {
      name: 'export_excel',
      says: 'An .xlsx file, its bytes in base64: one table as a view shows it, a whole table, or every table with a sheet for each.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/excel',
    },
    { base, table: ask.table.optional(), view: ask.view },
    async ({ bases }, actor, { base, table, view }) => {
      const now = bases.open(actor, base)
      if (isRefusal(now)) return now
      if (now.limited && table === undefined)
        return refuse('not_allowed', 'Not all of this base is open to you, so take one table at a time')
      const excel = await excelOf(now.base, table, view)
      return isRefusal(excel) ? excel : { excel }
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
    ({ bases }, actor, { base }) => {
      const now = bases.open(actor, base)
      if (isRefusal(now)) return now
      return now.limited
        ? refuse('not_allowed', 'Not all of this base is open to you, so you cannot export it. Ask an owner')
        : { file: fileOfBase(bases.title(base), now.base) }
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
    { file: z.record(z.string(), z.unknown()).describe('"file" of export_base'), title: title.optional() },
    ({ bases, origin }, actor, { file, title }) => {
      const made = bases.createFrom(actor, file, { title })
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
    { base, change: z.string().describe('The ID of a change, h_...'), changeId },
    ({ bases }, actor, { base, change, changeId }) => {
      const undone = bases.undo(actor, base, {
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
    { base, revision: revision.describe('From base_history. What this change did stays'), changeId },
    ({ bases }, actor, { base, revision, changeId }) => {
      const change = bases.restore(actor, base, revision, changeId ?? newId(''))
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
    { base, before: revision.optional().describe('Only changes before this revision') },
    ({ bases }, actor, { base, before }) => {
      const changes = bases.history(actor, base, before)
      return isRefusal(changes) ? changes : { changes }
    },
  ),
  action(
    {
      name: 'try_workflow',
      says: 'What a workflow would do, step by step, for one record or with some JSON. Nothing is saved or sent, but its scripts do run and show what they give. It can be off.',
      reads: true,
      method: 'POST',
      path: '/bases/:base/workflows/try',
    },
    {
      base,
      workflow,
      record: z.string().optional().describe('The ID of a record, r_..., unless it runs on a schedule or webhook'),
      data: z.json().optional().describe('What a webhook would bring'),
    },
    ({ automation }, actor, { base, workflow, record, data }) => automation.tryOut(actor, base, workflow, record, data),
  ),
  action(
    {
      name: 'run_workflow',
      says: 'Run a workflow with "when": "pressed" on some records, as a person does with a button. One that has nothing to do with a record runs once without any. The reply says what each step did.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/run',
    },
    { base, workflow, records: z.array(z.string()).max(1_000).default([]).describe('IDs of records, r_...') },
    ({ automation }, actor, { base, workflow, records }) => automation.press(actor, base, workflow, records),
  ),
  action(
    {
      name: 'workflow_runs',
      says: 'What workflows did lately, newest first: each step, how long it took in milliseconds, what went wrong and what still waits to be sent.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/workflows/runs',
    },
    { base, workflow: workflow.optional() },
    ({ bases, automation }, actor, { base, workflow }) => {
      const now = bases.open(actor, base),
        runs = automation.runs(actor, base)
      if (isRefusal(now)) return now
      if (isRefusal(runs)) return runs
      const one = workflow === undefined ? undefined : find('workflow', now.base.workflows, workflow)
      if (isRefusal(one)) return one
      return { runs: runs.filter((run) => one === undefined || run.workflow === one.id) }
    },
  ),
  action(
    {
      name: 'run_ai_field',
      says: 'Have AI write an AI field, for the blank records unless you say otherwise. It runs in the background: ai_waiting shows how far it is.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/ai/run',
    },
    {
      ...ask,
      field: aiField,
      records: z.array(z.string()).min(1).max(20_000).optional().describe('Only these, by ID'),
      all: z.boolean().default(false).describe('Also those that have a value, also where a person wrote it'),
    },
    ({ bases, aiFields }, actor, { base, field: name, records, all, ...asked }) => {
      const now = bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const found = findRecords(now.base, { ...asked, ids: records })
      if (isRefusal(found)) return found
      const field = find('field', found.table.fields, name)
      if (isRefusal(field)) return field
      const wanted = found.rows.filter(({ values }) => all || values[field.id] === undefined).map(({ id }) => id)
      return wanted.length === 0
        ? refuse(
            'invalid',
            `${field.name} is blank in none of these ${found.rows.length} records. Send all to write it again`,
          )
        : aiFields.run(actor, base, { table: found.table.id, field: field.id, records: wanted })
    },
  ),
  action(
    {
      name: 'ai_waiting',
      says: 'Which records wait for AI, what went wrong in others, and how much of the limit for today is used.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/ai',
    },
    { base },
    ({ aiFields }, actor, { base }) => aiFields.state(actor, base),
  ),
  action(
    {
      name: 'cancel_ai',
      says: 'Take back what still waits for AI in one field, and clear its problems.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/ai/cancel',
    },
    {
      base,
      table: ask.table,
      field: aiField,
      records: z.array(z.string()).min(1).max(20_000).optional().describe('Only these, by ID'),
    },
    ({ aiFields }, actor, { base, ...asked }) => aiFields.cancel(actor, base, asked),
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
      name: 'read_trash',
      says: 'Tables, records, fields and views that were deleted in the last 30 days, with who and when. Pass item on to bring_back.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/trash',
    },
    { base, after: z.int().nonnegative().default(0), limit: z.int().min(1).max(1_000).default(100) },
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
    { base, items: trashItems.describe('From read_trash'), changeId },
    ({ bases }, actor, { base, items, changeId }) => {
      const back = bases.bringBackFromTrash(actor, base, {
        items,
        changeId: changeId ?? newId(''),
        session: sessionOf(actor),
      })
      return isRefusal(back) ? back : { revision: back.change.revision, change: back.change.id, missing: back.missing }
    },
  ),
  action(
    {
      name: 'record_comments',
      says: 'The comments on a record in threads, and the people of this base. In a comment, <@person> is a person who is mentioned. Write with the edits addComment, changeComment, reactToComment, setCommentDone and deleteComment, and with add_comment_file.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/comments',
    },
    { base, table: ask.table, record },
    ({ bases, inbox }, actor, { base, table: name, record }) => {
      const open = bases.open(actor, base)
      if (isRefusal(open)) return open
      const now = open.base,
        table = find('table', now.tables, name)
      if (isRefusal(table)) return table
      if (table.records[record] === undefined)
        return refuse('not_there', `There is no record ${record} in ${table.name}`)
      return {
        threads: threadsOf(now, table.id, record).map(({ done, comments }) => ({
          done,
          comments: comments.map(({ id, by, byName, at, edited, text, files, reactions = {} }) => ({
            id,
            by,
            byName,
            at,
            ...(edited === undefined ? {} : { edited }),
            text,
            ...(files === undefined ? {} : { files: filesIn(files) }),
            reactions: Object.values(reactions).map(({ with: word, byName }) => ({ with: word, byName })),
          })),
        })),
        people: peopleHere(now).map(({ id, name }) => ({ id, name })),
        watching: inbox.watched(actor, base).includes(placeOf(table.id, record)),
      }
    },
  ),
  action(
    {
      name: 'add_comment_file',
      says: 'Comment on a record with a file, or add the file to a comment of this person. To rename or remove files, write their list with the edit changeComment. read_file reads one.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/comments/files',
    },
    {
      base,
      table: ask.table,
      record,
      comment: z.string().optional().describe('The comment to add it to, c_.... Makes a new one if left out'),
      text: z.string().max(10_000).default('').describe('What a new comment says. It can be blank'),
      replyTo: z.string().optional().describe('The comment that a new one answers'),
      name: z.string().min(1).max(300).describe('What the file is called, such as photo.png'),
      content: z
        .string()
        .min(1)
        .describe(`The content as base64, at most ${sizeText(mostForAgents)} of it`),
      changeId,
    },
    ({ bases }, actor, { base, table: tableName, record, comment, text, replyTo, name, content, changeId }) => {
      const now = bases.open(actor, base, 'commenter')
      if (isRefusal(now)) return now
      const table = find('table', now.base.tables, tableName)
      if (isRefusal(table)) return table
      const found = comment === undefined ? undefined : now.base.comments[comment]
      if (comment !== undefined && (found?.table !== table.id || found.record !== record))
        return refuse('not_there', `There is no comment ${comment} on this record`)
      if (table.records[record] === undefined)
        return refuse('not_there', `There is no record ${record} in ${table.name}`)
      const bytes = bytesIn(content)
      if (isRefusal(bytes)) return bytes
      const file = bases.addFile(actor, base, name, bytes)
      if (isRefusal(file)) return file
      const files = [...filesIn(found?.files), file].map(packFile),
        answers = replyTo === undefined ? {} : { replyTo }
      const change = bases.edit(actor, base, {
        changeId: changeId ?? newId(''),
        says: `Comment with the file ${file.name}`.slice(0, 300),
        edits: [
          found === undefined
            ? { edit: 'addComment', table: table.id, record, text, files, ...answers }
            : { edit: 'changeComment', comment: found.id, files },
        ],
        baseRevision: now.revision,
        session: sessionOf(actor),
      })
      if (isRefusal(change)) return change
      return {
        revision: change.revision,
        change: change.id,
        comment: change.puts[0]?.at.split('/')[1],
        file: filesNamed(change.puts.map(({ after }) => after)).at(-1),
      }
    },
  ),
  action(
    {
      name: 'read_notifications',
      says: 'What this person was told, newest first: comments that mention them, answers to them, comments on records they watch or made, records they were put in and changes of records they watch. Reading them here does not mark them as read.',
      reads: true,
      method: 'GET',
      path: '/notifications',
    },
    {
      unread: z.boolean().default(true).describe('Only what the person has not read yet'),
      after: z.int().nonnegative().default(0).describe('How many to skip: "next" of the reply before'),
      limit: z.int().min(1).max(200).default(50),
    },
    ({ inbox, origin }, actor, asked) => {
      const { unread, items, next } = inbox.list(actor, asked)
      return {
        unread,
        notifications: items.map((item) => ({
          says: inboxText(item),
          ...item,
          address: `${origin}/#${item.base}/${item.table}/${item.record}`,
        })),
        ...(next === undefined ? {} : { next }),
      }
    },
  ),
  action(
    {
      name: 'mark_notifications_read',
      says: 'Mark what this person was told as read. They no longer see it as new, so do it only when they ask.',
      reads: false,
      method: 'POST',
      path: '/notifications/read',
    },
    {
      ids: z.array(z.string().max(100)).min(1).max(1_000).optional().describe('From read_notifications'),
      all: z.literal(true).optional().describe('Everything, instead of ids'),
    },
    ({ inbox }, actor, { ids, all }) => {
      if ((ids === undefined) === (all === undefined)) return refuse('invalid', 'Send either ids or "all": true')
      inbox.read(actor.person.id, ids)
      return { unread: inbox.list(actor, { limit: 1 }).unread }
    },
  ),
  action(
    {
      name: 'notification_settings',
      says: 'What this person does not want to be told about, and whether they get emails about the rest.',
      reads: true,
      method: 'GET',
      path: '/notifications/settings',
    },
    {},
    ({ inbox }, actor) => ({ ...inbox.settings(actor.person.id), sendsMail: inbox.sendsMail }),
  ),
  action(
    {
      name: 'set_notification_settings',
      says: 'Change what this person is told about, in all of their bases. What you leave out stays. Do it only when they ask.',
      reads: false,
      method: 'POST',
      path: '/notifications/settings',
    },
    {
      off: inboxSettings.shape.off.optional().describe('All the kinds they do not want'),
      email: z.boolean().optional().describe('Whether they get emails'),
    },
    ({ inbox }, actor, { off, email }) => {
      const was = inbox.settings(actor.person.id)
      inbox.change(actor.person.id, { off: off ?? was.off, email: email ?? was.email })
      return { ...inbox.settings(actor.person.id), sendsMail: inbox.sendsMail }
    },
  ),
  action(
    {
      name: 'watch_record',
      says: 'Watch a record for this person, or stop. They are told when others change it or comment on it. What you do yourself is not told, except where you mention them.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/watch',
    },
    { base, table: ask.table, record, on: z.boolean().default(true) },
    ({ inbox }, actor, { base, ...asked }) => inbox.watch(actor, base, asked),
  ),
  action(
    {
      name: 'make_webhook',
      says: 'A new address that sets off a workflow with "when": "webhook". Other programs POST JSON to it. It holds a secret and is shown this once; the one before stops working.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/webhook',
    },
    { base, workflow },
    ({ automation, origin }, actor, { base, workflow }) => automation.makeWebhook(actor, base, workflow, origin),
  ),
  action(
    {
      name: 'set_secret_header',
      says: 'Keep a header with a key or password, such as Authorization, for everything the workflows of this base send to one host. Nobody can read it again.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/secrets',
    },
    {
      base,
      host: z.string().max(300).describe('With its port if the address has one, such as hooks.example.com'),
      name: z.string().max(100).describe('The name of the header'),
      value: z.string().max(4_000).nullable().describe('Null takes it away'),
    },
    ({ automation }, actor, { base, host, name, value }) => {
      const no = automation.setSecret(actor, base, host, name, value)
      return no ?? automation.secrets(actor, base)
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
    { base, form: z.string().describe('The ID or name of a form'), password: formPassword },
    ({ forms }, actor, { base, form, password }) => forms.setPassword(actor, base, form, password),
  ),
  action(
    {
      name: 'list_connections',
      says: 'What the steps "app", "email" and "send" of workflows can reach here: the services with their fields and what a connection to each needs, the connections of this base, the hosts this server sends to, and whether it can send email.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/workflows/connections',
    },
    { base },
    ({ automation }, actor, { base }) => automation.reach(actor, base),
  ),
  action(
    {
      name: 'set_connection',
      says: 'Keep a connection to Slack, Teams, Discord, Google Chat, Jira, GitHub, Linear or Notion under a name, for the workflow step "app". It replaces one of the same name. Nobody can read its address or token again. list_connections says what each needs.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/connections',
    },
    { base, ...connectionInput.shape },
    ({ automation }, actor, { base, ...given }) =>
      automation.setConnection(actor, base, given) ?? connectionsOf(automation, actor, base),
  ),
  action(
    {
      name: 'remove_connection',
      says: 'Take a connection away. Steps that use it send nothing until there is one of this name again.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/connections/remove',
    },
    { base, name: z.string().describe('From list_connections') },
    ({ automation }, actor, { base, name }) =>
      automation.removeConnection(actor, base, name) ?? connectionsOf(automation, actor, base),
  ),
  action(
    {
      name: 'add_change_webhook',
      says: 'Have every change of a base sent to an address, as it happens and in order: which records were added, changed or deleted, which fields changed with their new values, and new comments. The host has to be allowed by this server. The reply has a secret, shown this once. Each report is signed with it as standardwebhooks.com says: webhook-signature is "v1," and the base64 of the HMAC with SHA-256 of "{webhook-id}.{webhook-timestamp}.{body}", and the key is the base64 after "whsec_".',
      reads: false,
      method: 'POST',
      path: '/bases/:base/change-webhooks',
    },
    { base, ...hookInput },
    ({ automation }, actor, { base, ...asked }) => automation.addChangeHook(actor, base, asked),
  ),
  action(
    {
      name: 'list_change_webhooks',
      says: 'Who hears about changes of a base, how many reports still wait, what went wrong, and why one stopped. One that stopped has to be removed and added again.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/change-webhooks',
    },
    { base },
    ({ automation }, actor, { base }) => automation.changeHooks(actor, base),
  ),
  action(
    {
      name: 'remove_change_webhook',
      says: 'Stop sending changes to an address. Reports that still wait are dropped.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/change-webhooks/remove',
    },
    { base, hook: z.string().describe('From list_change_webhooks, l_...') },
    ({ automation }, actor, { base, hook }) => automation.removeChangeHook(actor, base, hook) ?? {},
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
    ({ bases }, actor, { base, fields: names, loose, after, limit, ...asked }) => {
      const now = bases.open(actor, base)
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
    ({ bases }, actor, { after, limit, ...asked }) => {
      const now = bases.open(actor, asked.base)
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
    ({ bases }, actor, { revision, changeId, ...asked }) => {
      const now = bases.open(actor, asked.base, 'editor')
      if (isRefusal(now)) return now
      const found = wouldReplace(now, asked)
      if (isRefusal(found)) return found
      const edits = replacingEdits(found.table.id, found.all)
      if (edits.length === 0) return refuse('no_change', 'There is nothing to replace')
      const says = `Replace "${asked.find.slice(0, 80)}" with "${asked.replace.slice(0, 80)}"`,
        done = save(bases, actor, asked.base, revision, edits, says, changeId)
      return isRefusal(done)
        ? done
        : {
            ...done,
            replaced: found.all.filter(({ problem }) => problem === undefined).length,
            left: found.all.filter(({ problem }) => problem !== undefined).length,
          }
    },
  ),
  ...shareActions,
]

function bytesIn(base64: string): Uint8Array | Refusal {
  const text = base64.replaceAll(/\s/g, ''),
    bytes = Buffer.from(text, 'base64'),
    plain = (one: string) => one.replace(/=+$/, '')
  // Letters that are not base64 are skipped without a word, so the same bytes have to give the same text.
  if (plain(bytes.toString('base64')) !== plain(text)) return refuse('invalid', 'The content is not base64')
  return bytes.length > mostForAgents
    ? refuse('too_large', `An agent can add at most ${sizeText(mostForAgents)} at a time`)
    : bytes
}
function textIn(content: Uint8Array): string | undefined {
  if (content.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch {
    return undefined
  }
}
const mostMade = 500
function save(
  bases: Parts['bases'],
  actor: Actor,
  base: string,
  baseRevision: number,
  edits: readonly RawEdit[],
  says: string,
  changeId = newId(''),
  operation?: { intent: string; fingerprint: string },
): Result {
  const change = bases.edit(actor, base, {
    changeId,
    says,
    edits,
    baseRevision,
    session: sessionOf(actor),
    ...(operation && { operation }),
  })
  if (isRefusal(change)) return change
  // The ID is the last part of the place of everything that is new.
  const news = change.puts.filter(
      ({ before, after }) =>
        before === null && after !== null && typeof after === 'object' && !Array.isArray(after) && 'id' in after,
    ),
    isRecord = ({ at }: { readonly at: string }) => at.split('/').at(-2) === 'records',
    records = news.filter(isRecord).length,
    // Nobody reads thousands of IDs, and an app cuts off the whole reply because of them.
    made = (records > mostMade ? news.filter((one) => !isRecord(one)) : news).map(
      ({ at }) => at.split('/').at(-1) ?? '',
    )
  const now = bases.open(actor, base),
    isPart = !isRefusal(now) && now.limited && pushesOthers(now.base, edits)
  return {
    revision: change.revision,
    change: change.id,
    made,
    ...(records > mostMade ? { madeRecords: records } : {}),
    ...(isPart ? { note: unseenStay } : {}),
  }
}
