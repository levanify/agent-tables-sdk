import { aiFields, aiOf, cellText, circleOf, inputsOf, isByAi, madeFrom } from './ai.ts'
import { linked } from './cells.ts'
import type { Base, Table } from './model.ts'
import { touchedBy } from './report.ts'
import { type Put, same } from './tree.ts'

/** One cell that AI fills. */
export interface AiCell {
  readonly table: string
  readonly field: string
  readonly record: string
}
/** Finds the records whose cell in a field may be another one now, also by way of the records they link to. */
function reach(before: Base, after: Base, puts: readonly Put[]) {
  const touched = touchedBy(before, after, puts),
    known = new Map<string, Set<string>>()
  const reached = (table: Table, id: string): ReadonlySet<string> => {
    const key = `${table.id}/${id}`,
      earlier = known.get(key)
    if (earlier !== undefined) return earlier
    const found = new Set(touched.get(table.id)),
      field = table.fields[id]
    known.set(key, found)
    if (field === undefined) return found
    if (field.kind === 'formula' || field.kind === 'button')
      for (const [, inside] of madeFrom(after, table, field))
        for (const record of reached(table, inside)) found.add(record)
    if (field.kind === 'match') {
      for (const [of, inside] of madeFrom(after, table, field)) {
        const changed = reached(of, inside)
        // Any record can have found one of the others. Whether its value is another one now is looked at later.
        const may = of.id === field.table && changed.size > 0 ? Object.keys(table.records) : changed
        for (const record of may) found.add(record)
      }
      return found
    }
    const link = field.kind === 'lookup' || field.kind === 'rollup' ? table.fields[field.link] : field
    if (link?.kind !== 'link') return found
    // What it links to now, and what it did before.
    for (const [target, inside] of madeFrom(after, table, field))
      for (const record of reached(target, inside))
        for (const base of [before, after]) {
          const mirror = base.tables[target.id]?.fields[link.mirror],
            row = base.tables[target.id]?.records[record]
          if (mirror?.kind === 'link' && row !== undefined) for (const one of linked(base, mirror, row)) found.add(one)
        }
    return found
  }
  return touched.size === 0 ? undefined : reached
}
/**
 * The cells that AI should write after a change: those whose fields to read hold something else now, and that
 * are blank or still hold what AI wrote.
 */
export function aiDue(before: Base, after: Base, puts: readonly Put[]): readonly AiCell[] {
  const all = aiFields(after),
    reached = all.length === 0 ? undefined : reach(before, after, puts)
  if (reached === undefined) return []
  return all.flatMap(([table, field]) => {
    const was = before.tables[table.id],
      ai = aiOf(field)
    // Undo and old files can bring back a circle that an edit is refused for.
    if (ai?.when !== 'changed' || circleOf(after, table, field) !== undefined) return []
    const inputs = inputsOf(ai).flatMap((id) => table.fields[id] ?? []),
      records = new Set(inputs.flatMap(({ id }) => [...reached(table, id)]))
    return [...records].flatMap((record) => {
      const row = table.records[record],
        old = was?.records[record],
        isBlank = row?.values[field.id] === undefined
      if (row === undefined || !(isBlank || isByAi(row, field.id))) return []
      // Written in the same change, as when an earlier version is brought back.
      if (old !== undefined && !isBlank && !same(old.values[field.id], row.values[field.id])) return []
      const isDue = inputs.some((input) => {
        const text = cellText(after, table, row, input),
          then = was?.fields[input.id]
        // A record that is new, or back from the trash.
        if (was === undefined || old === undefined) return isBlank && text !== ''
        // A field that was set up anew is not a change.
        return then?.kind === input.kind && cellText(before, was, old, then) !== text
      })
      return isDue ? [{ table: table.id, field: field.id, record }] : []
    })
  })
}
