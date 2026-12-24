import { linked, nameOf } from '../cells.ts'
import type { Base, Field, Table, Value } from '../model.ts'
import { type Refusal, refuse } from '../refusal.ts'
import type { Json, Put } from '../tree.ts'

/** What makes two values the same. Only the path of an address tells capitals apart. */
export const keyOfUnique = (field: Field, value: Value): string =>
  field.kind === 'url' ? String(value).trim() : String(value).trim().toLowerCase()
export const isUnique = (field: Field | undefined): boolean =>
  field !== undefined && 'unique' in field && field.unique === true

/** Says so when these steps leave the same value twice in a field where no two records may have the same. */
export function repeated(base: Base, puts: readonly Put[]): Refusal | undefined {
  const touched = new Map<string, Set<string>>()
  for (const { at, after } of puts) {
    const [top, tableId = '', part, , inside, valueId] = at.split('/'),
      fields = base.tables[tableId]?.fields
    if (top !== 'tables' || fields === undefined || after === null) continue
    const ids =
      part === 'fields' && inside === undefined
        ? [at.split('/')[3] ?? '']
        : part === undefined || (part === 'records' && inside === undefined)
          ? Object.keys(fields)
          : part === 'records' && inside === 'values' && valueId !== undefined
            ? [valueId]
            : []
    for (const id of ids)
      if (isUnique(fields[id])) {
        const known = touched.get(tableId) ?? new Set()
        touched.set(tableId, known.add(id))
      }
  }
  for (const [tableId, ids] of touched) {
    const table = base.tables[tableId]
    for (const id of ids) {
      const field = table?.fields[id],
        seen = new Set<string>()
      if (table === undefined || field === undefined) continue
      for (const row of Object.values(table.records)) {
        const value = row.values[id]
        if (value === undefined) continue
        const key = keyOfUnique(field, value)
        // Forms show this to people outside, so it does not say which record has it.
        if (seen.has(key))
          return refuse(
            'invalid',
            `More than one record has "${String(value).slice(0, 100)}" in ${field.name}, and no two may have the same`,
          )
        seen.add(key)
      }
    }
  }
  return undefined
}

const listOf = (value: Json | Value | undefined): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : []
/** Says so when these steps add a link where only one fits. Taking links away is always fine. */
export function tooManyLinks(base: Base, puts: readonly Put[]): Refusal | undefined {
  const tooMany = (table: Table, field: Field | undefined, record: string): Refusal | undefined => {
    const row = table.records[record]
    return field?.kind === 'link' && field.single === true && row !== undefined && linked(base, field, row).length > 1
      ? refuse('invalid', `${field.name} takes one record, and "${nameOf(base, table, record)}" would have more`)
      : undefined
  }
  for (const { at, before, after } of puts) {
    const [top, tableId = '', part, record = '', inside, valueId = ''] = at.split('/'),
      table = base.tables[tableId]
    if (top !== 'tables' || part !== 'records' || table === undefined || after === null) continue
    const written: Readonly<Record<string, Json>> =
      inside === undefined
        ? (after as { readonly values: Readonly<Record<string, Json>> }).values
        : inside === 'values'
          ? { [valueId]: after }
          : {}
    for (const [id, value] of Object.entries(written)) {
      const field = table.fields[id],
        target = field?.kind === 'link' ? base.tables[field.table] : undefined
      if (field?.kind !== 'link' || target === undefined) continue
      const had = inside === undefined ? [] : listOf(before),
        added = listOf(value).filter((one) => !had.includes(one))
      if (added.length === 0) continue
      const no = tooMany(table, field, record)
      if (no !== undefined) return no
      for (const other of added) {
        const back = tooMany(target, target.fields[field.mirror], other)
        if (back !== undefined) return back
      }
    }
  }
  return undefined
}
