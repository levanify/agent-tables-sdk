/** CSV and Excel, in and out. */
import { tableFromCsv } from '@agent-tables/engine'
import { int, text, withDefault } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { orRefuse, refuse } from '../data/refusals.ts'
import { csvOf } from '../rules/csv.ts'
import { newId } from '../rules/tokens.ts'
import { Bases } from '../services/bases.ts'
import { act } from './action.ts'
import { ask, base, changeId, title } from './inputs.ts'
import { save } from './saving.ts'
import { optional, saved } from './shapes.ts'
import { excelOf, planImport, tablesFromExcel } from './spreadsheets.ts'

const excel = text(11_000_000, 1).annotate({ description: 'An .xlsx file, its bytes in base64' })
const { revision, change, made, ...more } = saved
/** What an import would do, and with these it has done it. */
const imported = Schema.Struct({
  ...{ added: int, changed: int, same: int, leftOut: Schema.Array(Schema.String) },
  problems: Schema.Array(Schema.Struct({ line: int, field: Schema.String, message: Schema.String })),
  problemCount: int,
  ...{ revision: optional(revision), change: optional(change), made: optional(made), ...more },
})

export const exchangeActions = [
  act({
    name: 'import_csv',
    description:
      'Make a table from CSV text with headings in the first line. The kinds of the fields are guessed. To add rows to a table that is there, use addRecords in edit_base.',
    scope: 'write',
    path: '/bases/:base/import',
    kit: {},
    input: {
      base,
      name: title.annotate({ description: 'The name of the new table' }),
      csv: text(10_000_000, 1),
      changeId,
    },
    answer: Schema.Struct(saved),
    run: Effect.fnUntraced(function* ({ base, name, csv, changeId }, actor) {
      const { revision } = yield* (yield* Bases).open(actor, base, 'editor'),
        edits = yield* orRefuse(tableFromCsv(name, newId('t_'), csv))
      return yield* save(actor, base, { revision, edits, says: `Import ${name}`, changeId })
    }),
  }),
  act({
    name: 'export_csv',
    description: 'A table as CSV text, whole or as one view shows it.',
    scope: 'read',
    path: '/bases/:base/csv',
    kit: {},
    input: { base, table: ask.table, view: ask.view },
    answer: Schema.Struct({ csv: Schema.String }),
    run: Effect.fnUntraced(function* ({ base, table, view }, actor) {
      const now = yield* (yield* Bases).open(actor, base)
      return { csv: yield* orRefuse(csvOf(now.base, table, view)) }
    }),
  }),
  act({
    name: 'import_excel',
    description:
      'Make a table from each sheet of an .xlsx file, with headings in the first row. Formulas come in as their last result.',
    scope: 'write',
    path: '/bases/:base/import-excel',
    input: {
      base,
      excel,
      sheet: Schema.optional(Schema.String).annotate({ description: 'Only the sheet with this name' }),
      changeId,
    },
    answer: Schema.Struct(saved),
    run: Effect.fnUntraced(function* ({ base, excel, sheet, changeId }, actor) {
      const now = yield* (yield* Bases).open(actor, base, 'editor'),
        edits = yield* tablesFromExcel(now.base, excel, sheet)
      return yield* save(actor, base, { revision: now.revision, edits, says: 'Import from Excel', changeId })
    }),
  }),
  act({
    name: 'import_records',
    description:
      'Bring rows of CSV or Excel into a table that is there already: add them, or change the records that match. Look first with preview.',
    scope: 'write',
    path: '/bases/:base/import-records',
    input: {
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
    answer: imported,
    run: Effect.fnUntraced(function* ({ base, preview, changeId, ...asked }, actor) {
      const now = yield* (yield* Bases).open(actor, base, preview ? 'viewer' : 'editor')
      const { plan, leftOut } = yield* planImport(now.base, asked),
        { edits, problems, ...counts } = plan,
        said = { ...counts, leftOut, problems: problems.slice(0, 50), problemCount: problems.length }
      if (preview || edits.length === 0) return said
      const says = `Import into ${asked.table}`.slice(0, 300)
      return { ...said, ...(yield* save(actor, base, { revision: now.revision, edits, says, changeId })) }
    }),
  }),
  act({
    name: 'export_excel',
    description:
      'An .xlsx file, its bytes in base64: one table as a view shows it, a whole table, or every table with a sheet for each.',
    scope: 'read',
    path: '/bases/:base/excel',
    input: { base, table: Schema.optional(ask.table), view: ask.view },
    answer: Schema.Struct({ excel: Schema.String }),
    run: Effect.fnUntraced(function* ({ base, table, view }, actor) {
      const now = yield* (yield* Bases).open(actor, base)
      if (now.limited && table === undefined)
        return yield* refuse('not_allowed', 'Not all of this base is open to you, so take one table at a time')
      return { excel: yield* excelOf(now.base, table, view) }
    }),
  }),
] as const
