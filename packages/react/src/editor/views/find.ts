import { type Base, type Field, hasWords, type Row, type Table } from '@agent-tables/engine'
import type { Line, Spot } from './lines.ts'

/** The fields of each record that have the words in them. */
export function foundIn(
  base: Base,
  table: Table,
  rows: readonly Row[],
  fields: readonly Field[],
  words: string,
): ReadonlyMap<string, readonly string[]> {
  const found = new Map<string, readonly string[]>()
  if (words === '') return found
  for (const row of rows) {
    const ids = fields.filter((field) => hasWords(base, table, row, field, words)).map(({ id }) => id)
    if (ids.length > 0) found.set(row.id, ids)
  }
  return found
}
/** Every match on the lines of the grid, from top to bottom and from left to right. */
export function spotsOf(
  lines: readonly Line[],
  fields: readonly Field[],
  found: ReadonlyMap<string, readonly string[]>,
): readonly Spot[] {
  if (found.size === 0) return []
  const columns = new Map(fields.map(({ id }, column) => [id, column]))
  return lines.flatMap((one, line) =>
    one.kind !== 'row'
      ? []
      : (found.get(one.row.id) ?? []).flatMap((id) => {
          const column = columns.get(id)
          return column === undefined ? [] : [{ line, column }]
        }),
  )
}
/** The match after or before a cell. It starts again at the other end. */
export function nextSpot(spots: readonly Spot[], at: Spot | undefined, way: 1 | -1): Spot | undefined {
  if (at === undefined) return spots.at(way === 1 ? 0 : -1)
  const isPast = ({ line, column }: Spot) => (line - at.line || column - at.column) * way > 0
  return way === 1 ? (spots.find(isPast) ?? spots[0]) : (spots.findLast(isPast) ?? spots.at(-1))
}
