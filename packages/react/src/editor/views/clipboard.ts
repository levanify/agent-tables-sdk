import {
  type Base,
  cell,
  type Field,
  type Json,
  type RawEdit,
  type Row,
  readCsv,
  type Table,
  textOf,
} from '@agent-tables/engine'
import type { MayWrite } from '../../cells/base-now.ts'
import { typed } from '../../cells/input.tsx'
import { newId } from '../../host.ts'

const quoted = (text: string): string => (/["\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)
/** Cells as a spreadsheet reads them. */
export const copied = (base: Base, table: Table, rows: readonly Row[], fields: readonly Field[]): string =>
  rows
    .map((row) =>
      fields
        .map((field) => {
          const value = cell(base, table, row, field)
          return quoted(typeof value === 'number' ? typed(field, value) : textOf(base, field, value, table))
        })
        .join('\t'),
    )
    .join('\n')

/** Writes copied cells over the grid. Rows past the end become new records, and one value fills a whole selection. */
export function pasteEdits(
  table: Table,
  text: string,
  rows: readonly Row[],
  fields: readonly Field[],
  selected: { readonly rows: number; readonly fields: number },
  start: Readonly<Record<string, Json>>,
  mayWrite: MayWrite,
): readonly RawEdit[] {
  const lines = readCsv(text.replace(/\r?\n$/, ''), '\t')
  const [first = []] = lines,
    isOne = lines.length === 1 && first.length === 1
  const height = isOne ? selected.rows : Math.max(lines.length, 1),
    width = isOne ? selected.fields : Math.max(...lines.map((line) => line.length))
  const changed: { id: string; values: Record<string, Json> }[] = [],
    added: { id: string; values: Record<string, Json> }[] = []
  for (let line = 0; line < height; line++) {
    const values: Record<string, Json> = {}
    for (let column = 0; column < width; column++) {
      const field = fields[column],
        value = isOne ? first[0] : lines[line]?.[column]
      // The text of a files cell is only names, so there is nothing to write.
      if (field === undefined || value === undefined || !mayWrite(table, field) || field.kind === 'files') continue
      // Nobody signs by copying the word. A blank still takes a signature away.
      if (field.kind !== 'signature' || value === '') values[field.id] = value
    }
    if (Object.keys(values).length === 0) continue
    const row = rows[line]
    if (row === undefined) added.push({ id: `r_${newId()}`, values: { ...start, ...values } })
    else changed.push({ id: row.id, values })
  }
  return [
    ...(changed.length === 0 ? [] : [{ edit: 'setValues', table: table.id, records: changed, newOptions: true }]),
    ...(added.length === 0 ? [] : [{ edit: 'addRecords', table: table.id, records: added, newOptions: true }]),
  ]
}
