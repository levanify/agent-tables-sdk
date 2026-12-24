import { cell, textOf } from './cells.ts'
import type { RawEdit } from './change.ts'
import type { Base, Field, Kind, Row, Table, Value } from './model.ts'
import { isRefusal } from './refusal.ts'
import type { Json } from './tree.ts'
import { valueIn } from './values.ts'

const written: ReadonlySet<Kind> = new Set([
  'text',
  'long',
  'email',
  'url',
  'phone',
  'barcode',
  'number',
  'date',
  'choice',
  'location',
])
/** Fields whose values are words or figures that somebody wrote. */
export const canReplace = (field: Field): boolean => written.has(field.kind) && field.synced !== true

export interface Replacing {
  readonly find: string
  readonly replace: string
  readonly matchCase?: boolean | undefined
  /** Only cells that hold nothing else. */
  readonly whole?: boolean | undefined
}
export interface Replaced {
  readonly record: string
  readonly field: string
  readonly before: string
  readonly after: string
  /** What the field would keep. */
  readonly value: Value | null
  /** Why this one cannot be changed. */
  readonly problem?: string
}
/** What finding and replacing would change, without changing it. */
export function replaced(
  base: Base,
  table: Table,
  rows: readonly Row[],
  fields: readonly Field[],
  { find, replace, matchCase = false, whole = false }: Replacing,
): readonly Replaced[] {
  if (find === '') return []
  const escaped = find.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    pattern = new RegExp(whole ? `^${escaped}$` : escaped, matchCase ? 'gu' : 'giu')
  return rows.flatMap((row) =>
    fields.filter(canReplace).flatMap((field): readonly Replaced[] => {
      const value = cell(base, table, row, field)
      if (value === undefined) return []
      // A number is changed as it is written, without its currency or separators.
      const text = typeof value === 'number' ? String(value) : textOf(base, field, value, table),
        next = text.replaceAll(pattern, () => replace)
      if (next === text) return []
      const kept = valueIn(base, field, next)
      const about = { record: row.id, field: field.id, before: text, after: next }
      return [isRefusal(kept) ? { ...about, value: null, problem: kept.message } : { ...about, value: kept }]
    }),
  )
}
/** The edits that make these changes. Those that cannot be made are left out. */
export function replacingEdits(table: string, all: readonly Replaced[]): readonly RawEdit[] {
  const records = new Map<string, Record<string, Value | null>>()
  for (const { record, field, value, problem } of all) {
    if (problem !== undefined) continue
    records.set(record, { ...records.get(record), [field]: value })
  }
  return settingEdits(
    table,
    [...records].map(([id, values]) => ({ id, values })),
  )
}
const most = 5_000
/** Writes values in any number of records. One edit takes only so many. */
export function settingEdits(
  table: string,
  rows: readonly { readonly id: string; readonly values: Readonly<Record<string, Json>> }[],
): readonly RawEdit[] {
  return Array.from({ length: Math.ceil(rows.length / most) }, (_, at) => ({
    edit: 'setValues',
    table,
    records: rows.slice(at * most, (at + 1) * most),
  }))
}
