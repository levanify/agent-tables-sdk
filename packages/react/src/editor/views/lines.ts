import { type Base, type Field, type Group, groups, type Row, type Table } from '@agent-tables/engine'

/** The grid from top to bottom: headings of groups, and records. */
export type Line =
  | { readonly kind: 'group'; readonly group: Group; readonly isOpen: boolean }
  | { readonly kind: 'row'; readonly row: Row; readonly number: number; readonly group: string | undefined }
  | { readonly kind: 'add'; readonly group: string | undefined }

export function linesOf(
  base: Base,
  table: Table,
  rows: readonly Row[],
  by: Field | undefined,
  shut: readonly string[],
  canAdd: boolean,
): readonly Line[] {
  const end = (group: string | undefined): readonly Line[] => (canAdd ? [{ kind: 'add', group }] : [])
  if (by === undefined)
    return [...rows.map((row, at): Line => ({ kind: 'row', row, number: at + 1, group: undefined })), ...end(undefined)]
  return groups(base, table, rows, by).flatMap((group): readonly Line[] => {
    const isOpen = !shut.includes(group.key)
    const heading: Line = { kind: 'group', group, isOpen }
    if (!isOpen) return [heading]
    return [
      heading,
      ...group.rows.map((row, at): Line => ({ kind: 'row', row, number: at + 1, group: group.key })),
      ...end(group.key),
    ]
  })
}

export interface Spot {
  readonly line: number
  readonly column: number
}
export interface Box {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
}
export const boxOf = (a: Spot, b: Spot): Box => ({
  top: Math.min(a.line, b.line),
  bottom: Math.max(a.line, b.line),
  left: Math.min(a.column, b.column),
  right: Math.max(a.column, b.column),
})
export const isIn = (box: Box, line: number, column: number): boolean =>
  line >= box.top && line <= box.bottom && column >= box.left && column <= box.right
/** The next record up or down, past headings. Stays put at the ends. */
export function step(lines: readonly Line[], from: number, by: number): number {
  const way = Math.sign(by)
  let at = from,
    left = Math.abs(by)
  for (let next = from + way; next >= 0 && next < lines.length && left > 0; next += way)
    if (lines[next]?.kind === 'row') {
      at = next
      left--
    }
  return at
}
