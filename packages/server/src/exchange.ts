import {
  type Base,
  columnsFor,
  fieldsIn,
  find,
  findRecords,
  type Imported,
  type Input,
  importInto,
  isRefusal,
  type RawEdit,
  type Refusal,
  readCsv,
  readExcel,
  refuse,
  type Sheet,
  tablesFromSheets,
  writeBaseExcel,
  writeExcel,
} from '@agent-tables/engine'
import { newId } from './rules/tokens.ts'

/** Excel files go through JSON, where bytes are written in base64. */
const bytesIn = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))

async function sheetsOf(excel: string, name: string | undefined): Promise<readonly Sheet[] | Refusal> {
  const sheets = await readExcel(bytesIn(excel))
  if (isRefusal(sheets) || name === undefined) return sheets
  const sheet = find(
    'sheet',
    sheets.map((one) => ({ ...one, id: one.name })),
    name,
  )
  return isRefusal(sheet) ? sheet : [sheet]
}
export async function tablesFromExcel(
  base: Base,
  excel: string,
  sheet: string | undefined,
): Promise<readonly RawEdit[] | Refusal> {
  const sheets = await sheetsOf(excel, sheet)
  if (isRefusal(sheets)) return sheets
  const made = tablesFromSheets(base, sheets, () => newId('t_'))
  return isRefusal(made) ? made : made.edits
}
export async function excelOf(
  base: Base,
  table: string | undefined,
  view: string | undefined,
): Promise<string | Refusal> {
  if (table === undefined) {
    if (view !== undefined) return refuse('invalid', 'Say which table the view is in')
    return Buffer.from(await writeBaseExcel(base)).toString('base64')
  }
  const found = findRecords(base, { table, view })
  if (isRefusal(found)) return found
  const fields = fieldsIn(found.table, found.view ?? {}).filter(({ id }) => found.view?.hidden.includes(id) !== true)
  return Buffer.from(await writeExcel(base, [{ table: found.table, rows: found.rows, fields }])).toString('base64')
}

export interface FileAsked {
  readonly table: string
  readonly csv?: string | undefined
  readonly excel?: string | undefined
  readonly sheet?: string | undefined
  readonly columns?: Readonly<Record<string, string | null>> | undefined
  readonly match?: string | undefined
}
/** The rows of a file, whichever kind it is. */
async function rowsOf({ csv, excel, sheet }: FileAsked): Promise<readonly (readonly Input[])[] | Refusal> {
  if ((csv === undefined) === (excel === undefined)) return refuse('invalid', 'Send either "csv" or "excel"')
  if (csv !== undefined) return readCsv(csv)
  const sheets = await sheetsOf(excel ?? '', sheet)
  if (isRefusal(sheets)) return sheets
  const [first, second] = sheets.filter(({ rows }) => rows.length > 0)
  if (second !== undefined)
    return refuse('invalid', `Say which sheet to take: ${sheets.map(({ name }) => `"${name}"`).join(', ')}`)
  return first?.rows ?? []
}
/** What a file would do to a table, and which of its columns go nowhere. */
export async function planImport(
  base: Base,
  asked: FileAsked,
): Promise<{ readonly plan: Imported; readonly leftOut: readonly string[] } | Refusal> {
  const table = find('table', base.tables, asked.table)
  if (isRefusal(table)) return table
  const rows = await rowsOf(asked)
  if (isRefusal(rows)) return rows
  const [headings] = rows
  if (headings === undefined) return refuse('invalid', 'There is nothing in this file')
  const names = headings.map((heading) => String(heading).trim()),
    wanted = new Map(
      Object.entries(asked.columns ?? {}).map(([heading, field]) => [heading.trim().toLowerCase(), field]),
    )
  for (const heading of wanted.keys())
    if (!names.some((name) => name.toLowerCase() === heading))
      return refuse(
        'not_there',
        `There is no column "${heading}". There are ${names.map((name) => `"${name}"`).join(', ')}`,
      )
  const columns = columnsFor(table, headings).map((column, at) => {
    const field = wanted.get(names[at]?.toLowerCase() ?? '')
    return field === undefined ? column : field === null ? undefined : { field }
  })
  const plan = importInto(base, table.id, rows, columns, asked.match)
  return isRefusal(plan) ? plan : { plan, leftOut: names.filter((_, at) => columns[at] === undefined) }
}
