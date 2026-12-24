import { cell } from './cells.ts'
import type { Base, FieldOf, Row, Table, View } from './model.ts'

/** How deep a table that links to itself goes in a list. */
export const mostLevels = 5
/** One record of a list, with the records under it. */
export interface Outlined {
  readonly table: Table
  readonly row: Row
  /** From 1. */
  readonly level: number
  readonly under: readonly Outlined[]
  /** Records under this one that do not show, because it is on the last level. */
  readonly deeper: number
}

/**
 * The records of a list under each other. A record whose parent is not in the view stands at the top, and so
 * does one of each loop of parents, so no record is lost.
 */
export function outlineOf(base: Base, table: Table, view: View, rows: readonly Row[]): readonly Outlined[] {
  const parent = view.parent === undefined ? undefined : table.fields[view.parent]
  if (parent?.kind === 'link' && parent.table === table.id) return underParents(base, table, parent, rows)
  const grow = (from: Table, row: Row, level: number): Outlined => {
    const link = from.fields[view.below?.[level - 1] ?? ''],
      target = link?.kind === 'link' ? base.tables[link.table] : undefined
    if (link === undefined || target === undefined) return { table: from, row, level, under: [], deeper: 0 }
    const ids = cell(base, from, row, link),
      under = (Array.isArray(ids) ? (ids as readonly string[]) : []).flatMap((id) => target.records[id] ?? [])
    return { table: from, row, level, under: under.map((one) => grow(target, one, level + 1)), deeper: 0 }
  }
  return rows.map((row) => grow(table, row, 1))
}
function underParents(base: Base, table: Table, parent: FieldOf<'link'>, rows: readonly Row[]): readonly Outlined[] {
  const shown = new Set(rows.map(({ id }) => id)),
    under = new Map<string, Row[]>(),
    top = new Set<Row>()
  for (const row of rows) {
    const ids = cell(base, table, row, parent),
      above = Array.isArray(ids) ? (ids as readonly string[]).find((id) => shown.has(id)) : undefined,
      list = above === undefined ? undefined : under.get(above)
    if (above === undefined) top.add(row)
    else if (list === undefined) under.set(above, [row])
    else list.push(row)
  }
  const seen = new Set<string>()
  const reach = (from: Row) => {
    const open = [from]
    for (let row = open.pop(); row !== undefined; row = open.pop()) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      for (const one of under.get(row.id) ?? []) open.push(one)
    }
  }
  for (const row of top) reach(row)
  // Whoever cannot be reached from the top is in a loop, or under one. The first of them starts it.
  for (const row of rows)
    if (!seen.has(row.id)) {
      top.add(row)
      reach(row)
    }
  const grow = (row: Row, level: number): Outlined => {
    const next = (under.get(row.id) ?? []).filter((one) => !top.has(one))
    return level === mostLevels
      ? { table, row, level, under: [], deeper: next.length }
      : { table, row, level, under: next.map((one) => grow(one, level + 1)), deeper: 0 }
  }
  return rows.filter((row) => top.has(row)).map((row) => grow(row, 1))
}
