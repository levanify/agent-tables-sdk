/** CSV and Excel, in and out. */
import { isRefusal, refuse, tableFromCsv } from '@agent-tables/engine'
import { text, withDefault } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { action } from '../action.ts'
import { csvOf } from '../csv.ts'
import { excelOf, planImport, tablesFromExcel } from '../exchange.ts'
import { newId } from '../rules/tokens.ts'
import { ask, base, changeId, title } from './inputs.ts'
import { save } from './saving.ts'

const excel = text(11_000_000, 1).annotate({ description: 'An .xlsx file, its bytes in base64' })

export const exchangeActions = [
  action(
    {
      name: 'import_csv',
      kit: {},
      says: 'Make a table from CSV text with headings in the first line. The kinds of the fields are guessed. To add rows to a table that is there, use addRecords in edit_base.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/import',
    },
    { base, name: title.annotate({ description: 'The name of the new table' }), csv: text(10_000_000, 1), changeId },
    async ({ bases }, actor, { base, name, csv, changeId }) => {
      const now = await bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const edits = tableFromCsv(name, newId('t_'), csv)
      return isRefusal(edits) ? edits : await save(bases, actor, base, now.revision, edits, `Import ${name}`, changeId)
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
    async ({ bases }, actor, { base, table, view }) => {
      const now = await bases.open(actor, base)
      if (isRefusal(now)) return now
      const csv = csvOf(now.base, table, view)
      return isRefusal(csv) ? csv : { csv }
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
    {
      base,
      excel,
      sheet: Schema.optional(Schema.String).annotate({ description: 'Only the sheet with this name' }),
      changeId,
    },
    async ({ bases }, actor, { base, excel, sheet, changeId }) => {
      const now = await bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const edits = await tablesFromExcel(now.base, excel, sheet)
      return isRefusal(edits)
        ? edits
        : await save(bases, actor, base, now.revision, edits, 'Import from Excel', changeId)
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
      csv: Schema.optional(text(10_000_000, 1)).annotate({ description: 'Text with headings in the first line' }),
      excel: Schema.optional(excel),
      sheet: Schema.optional(Schema.String).annotate({
        description: 'The sheet to take, if the Excel file has several',
      }),
      columns: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Schema.String))).annotate({
        description:
          'Headings and the field each goes to. Null leaves one out. The others go to the field of the same name',
      }),
      match: Schema.optional(Schema.String).annotate({
        description:
          'A field. A row whose value in it is in the table already changes that record, and blanks leave it as it is',
      }),
      preview: Schema.Boolean.pipe(withDefault(false)).annotate({
        description: 'Say what would happen, and change nothing',
      }),
      changeId,
    },
    async ({ bases }, actor, { base, preview, changeId, ...asked }) => {
      const now = await bases.open(actor, base, preview ? 'viewer' : 'editor')
      if (isRefusal(now)) return now
      const planned = await planImport(now.base, asked)
      if (isRefusal(planned)) return planned
      const { edits, problems, ...counts } = planned.plan,
        said = { ...counts, leftOut: planned.leftOut, problems: problems.slice(0, 50), problemCount: problems.length }
      if (preview || edits.length === 0) return said
      const saved = await save(
        bases,
        actor,
        base,
        now.revision,
        edits,
        `Import into ${asked.table}`.slice(0, 300),
        changeId,
      )
      return isRefusal(saved) ? saved : { ...said, ...saved }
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
    { base, table: Schema.optional(ask.table), view: ask.view },
    async ({ bases }, actor, { base, table, view }) => {
      const now = await bases.open(actor, base)
      if (isRefusal(now)) return now
      if (now.limited && table === undefined)
        return refuse('not_allowed', 'Not all of this base is open to you, so take one table at a time')
      const excel = await excelOf(now.base, table, view)
      return isRefusal(excel) ? excel : { excel }
    },
  ),
] as const
