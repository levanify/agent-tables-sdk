import type { Branch, Row, View } from '@agent-tables/engine'

/** The grid from top to bottom: headings of groups, and records. */
export type Line =
  | { readonly kind: 'group'; readonly group: Branch; readonly level: number; readonly isOpen: boolean }
  | { readonly kind: 'row'; readonly row: Row; readonly number: number; readonly group: string | undefined }
  /** Adds a record to a group, given with the groups it is in, the outermost first. */
  | { readonly kind: 'add'; readonly within: readonly Branch[] }

export function linesOf(
  rows: readonly Row[],
  groups: readonly Branch[] | undefined,
  shut: ReadonlySet<string>,
  canAdd: boolean,
): readonly Line[] {
  const lines: Line[] = []
  const put = (some: readonly Row[], within: readonly Branch[]) => {
    const group = within.at(-1)?.path
    some.forEach((row, at) => {
      lines.push({ kind: 'row', row, number: at + 1, group })
    })
    if (canAdd) lines.push({ kind: 'add', within })
  }
  const walk = (some: readonly Branch[], within: readonly Branch[]) => {
    for (const group of some) {
      const isOpen = !shut.has(group.path)
      lines.push({ kind: 'group', group, level: within.length, isOpen })
      if (!isOpen) continue
      if (group.inside.length > 0) walk(group.inside, [...within, group])
      else put(group.rows, [...within, group])
    }
  }
  if (groups === undefined) put(rows, [])
  else walk(groups, [])
  return lines
}
export const pathsOf = (groups: readonly Branch[]): readonly string[] =>
  groups.flatMap(({ path, inside }) => [path, ...pathsOf(inside)])

export const lineHeight = 34
/** The numbers of the records, left of the columns. */
export const edgeWidth = 64
/** How high a record is, and how many lines of text fit in it. */
export const rowSizes: Readonly<
  Record<NonNullable<View['rowHeight']>, { readonly high: number; readonly text: number }>
> = {
  short: { high: lineHeight, text: 1 },
  medium: { high: 56, text: 2 },
  tall: { high: 90, text: 4 },
  extraTall: { high: 128, text: 6 },
}
/** Where each line starts, and after the last one where they end. Only records are higher than usual. */
export function topsOf(lines: readonly Line[], high: number): Float64Array {
  const tops = new Float64Array(lines.length + 1)
  let top = 0
  lines.forEach(({ kind }, at) => {
    tops[at] = top
    top += kind === 'row' ? high : lineHeight
  })
  tops[lines.length] = top
  return tops
}
/** The line at a height. Above and below the lines it is the first and the last. */
export function lineAt(tops: Float64Array, y: number): number {
  let low = 0,
    high = Math.max(0, tops.length - 2)
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((tops[middle] ?? 0) <= y) low = middle
    else high = middle - 1
  }
  return low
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
/** The lines to draw, from top to bottom. The one that is written in stays, because its box holds the text. */
export function drawn(lines: readonly Line[], top: number, bottom: number, written = top) {
  const all = lines.slice(top, bottom).map((line, index) => ({ line, lineAt: top + index })),
    line = lines[written]
  if (line === undefined || (written >= top && written < bottom)) return all
  return written < top ? [{ line, lineAt: written }, ...all] : [...all, { line, lineAt: written }]
}

export interface Columns {
  /** How many of the first columns stay while the rest scrolls. */
  readonly still: number
  readonly from: number
  readonly to: number
  /** The width of the columns between the ones that stay and the first one on the screen. */
  readonly before: number
}
/** Where a column stands that stays while the rest scrolls. */
export const leftOf = (widths: readonly number[], at: number): number =>
  widths.slice(0, at).reduce((sum, width) => sum + width, edgeWidth)
/** The columns on the screen: the ones that stay, the ones scrolled to, and up to the one that is written in. */
export function columnsOf(
  widths: readonly number[],
  frozen: number,
  left: number,
  room: number,
  written?: number,
): Columns {
  // On a small screen fewer columns stay, so that there is room to see the others.
  let still = 0
  for (let taken = edgeWidth; still < Math.min(frozen, widths.length); still++) {
    taken += widths[still] ?? 0
    if (still > 0 && taken > room * 0.75) break
  }
  let x = 0,
    from = widths.length,
    to = still,
    before = 0
  for (let at = still; at < widths.length; at++) {
    const wide = widths[at] ?? 0
    if ((x + wide >= left - 200 && x <= left + room) || at === written) {
      if (from === widths.length) {
        from = at
        before = x
      }
      to = at + 1
    }
    x += wide
  }
  return { still, from: Math.min(from, to), to, before }
}
