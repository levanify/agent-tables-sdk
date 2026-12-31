/** What a file of rows would do to a base, and a base as an Excel file. Files go through JSON, with their bytes in base64. */
import {
  type Base,
  columnsFor,
  fieldsIn,
  find,
  findRecords,
  importInto,
  readCsv,
  readExcel,
  tablesFromSheets,
  writeBaseExcel,
  writeExcel,
} from '@agent-tables/engine'
import { Effect, Schema } from 'effect'
import { orRefuse, refuse } from '../data/refusals.ts'
import { newId } from '../rules/tokens.ts'

/** The library broke. That is nothing somebody did wrong. */
class ExcelBroke extends Schema.TaggedError<ExcelBroke, { readonly brand: unique symbol }>()('ExcelBroke', {
  cause: Schema.Defect(),
}) {}
const excel = <T>(work: () => Promise<T>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new ExcelBroke({ cause }) }).pipe(
    Effect.catchTag('ExcelBroke', ({ cause }) => Effect.die(cause)),
  )

const sheetsOf = Effect.fnUntraced(function* (sent: string, name: string | undefined) {
  const bytes = new Uint8Array(Buffer.from(sent, 'base64')),
    sheets = yield* orRefuse(yield* excel(() => readExcel(bytes)))
  if (name === undefined) return sheets
  const named = sheets.map((one) => ({ ...one, id: one.name }))
  return [yield* orRefuse(find('sheet', named, name))]
})
/** The edits that make a table of each sheet. */
export const tablesFromExcel = Effect.fnUntraced(function* (base: Base, sent: string, sheet: string | undefined) {
  const sheets = yield* sheetsOf(sent, sheet)
  return (yield* orRefuse(tablesFromSheets(base, sheets, () => newId('t_')))).edits
})
export const excelOf = Effect.fnUntraced(function* (base: Base, table: string | undefined, view: string | undefined) {
  if (table === undefined) {
    if (view !== undefined) return yield* refuse('invalid', 'Say which table the view is in')
    return Buffer.from(yield* excel(() => writeBaseExcel(base))).toString('base64')
  }
  const { rows, view: shown, ...found } = yield* orRefuse(findRecords(base, { table, view })),
    fields = fieldsIn(found.table, shown ?? {}).filter(({ id }) => shown?.hidden.includes(id) !== true)
  const written = [{ table: found.table, rows, fields }]
  return Buffer.from(yield* excel(() => writeExcel(base, written))).toString('base64')
})

export interface FileAsked {
  readonly table: string
  readonly csv?: string | undefined
  readonly excel?: string | undefined
  readonly sheet?: string | undefined
  readonly columns?: Readonly<Record<string, string | null>> | undefined
  readonly match?: string | undefined
}
/** The rows of a file, whichever kind it is. */
const rowsOf = Effect.fnUntraced(function* ({ csv, sheet, ...asked }: FileAsked) {
  if ((csv === undefined) === (asked.excel === undefined))
    return yield* refuse('invalid', 'Send either "csv" or "excel"')
  if (csv !== undefined) return yield* orRefuse(readCsv(csv))
  const sheets = yield* sheetsOf(asked.excel ?? '', sheet),
    [first, second] = sheets.filter(({ rows }) => rows.length > 0)
  if (second !== undefined)
    return yield* refuse('invalid', `Say which sheet to take: ${sheets.map(({ name }) => `"${name}"`).join(', ')}`)
  return first?.rows ?? []
})
/** What a file would do to a table, and which of its columns go nowhere. */
export const planImport = Effect.fnUntraced(function* (base: Base, asked: FileAsked) {
  const table = yield* orRefuse(find('table', base.tables, asked.table)),
    rows = yield* rowsOf(asked),
    [headings] = rows
  if (headings === undefined) return yield* refuse('invalid', 'There is nothing in this file')
  const names = headings.map((heading) => String(heading).trim()),
    wanted = new Map(
      Object.entries(asked.columns ?? {}).map(([heading, field]) => [heading.trim().toLowerCase(), field]),
    )
  for (const heading of wanted.keys())
    if (!names.some((name) => name.toLowerCase() === heading))
      return yield* refuse(
        'not_there',
        `There is no column "${heading}". There are ${names.map((name) => `"${name}"`).join(', ')}`,
      )
  const columns = columnsFor(table, headings).map((column, at) => {
    const field = wanted.get(names[at]?.toLowerCase() ?? '')
    return field === undefined ? column : field === null ? undefined : { field }
  })
  const plan = yield* orRefuse(importInto(base, table.id, rows, columns, asked.match))
  return { plan, leftOut: names.filter((_, at) => columns[at] === undefined) }
})
