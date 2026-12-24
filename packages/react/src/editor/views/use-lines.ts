import { type Base, branches, groupsOf, type Row, type Table, type View } from '@agent-tables/engine'
import { useState } from 'react'
import { linesOf, pathsOf, rowSizes, topsOf } from './lines.ts'

/**
 * The lines of a grid with its groups open or closed. It stands apart from the grid, which draws itself again
 * on every scroll, so that many records are grouped only when they or the view change.
 */
export function useLines(base: Base, table: Table, view: View, rows: readonly Row[], canAdd: boolean) {
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const by = groupsOf(table, view),
    groups = by.length === 0 ? undefined : branches(base, table, rows, by, view.hideEmptyGroups !== true),
    lines = linesOf(rows, groups, shut, canAdd)
  return {
    lines,
    tops: topsOf(lines, rowSizes[view.rowHeight ?? 'short'].high),
    isGrouped: groups !== undefined,
    toggle: (path: string) =>
      setShut((before) => {
        const next = new Set(before)
        if (!next.delete(path)) next.add(path)
        return next
      }),
    shutAll: (isShut: boolean) => setShut(new Set(isShut ? pathsOf(groups ?? []) : [])),
  }
}
