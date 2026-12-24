import type { Base, Field, Table } from './model.ts'
import { type Refusal, refuse } from './refusal.ts'
import { type Json, type Put, same } from './tree.ts'

/** A field or a table without what ties it to a source, for a copy that stands on its own. */
export function withoutMark<One extends Field>(field: One): One {
  if (field.synced === undefined) return field
  const { synced: _synced, ...rest } = field
  return rest as One
}
export function withoutSource({ source: _source, ...table }: Table): Table {
  return table
}
export const withoutSources = (tables: Base['tables']): Base['tables'] =>
  Object.fromEntries(
    Object.entries(tables).map(([id, table]) => [
      id,
      table.source === undefined
        ? table
        : {
            ...withoutSource(table),
            fields: Object.fromEntries(Object.entries(table.fields).map(([id, field]) => [id, withoutMark(field)])),
          },
    ]),
  )

/**
 * Why a change may not be made to a table that is filled from elsewhere. Its records, and the fields that come
 * from there, change only where they are from. Fields of its own, views and templates are free.
 */
export function syncedProblem(base: Base, puts: readonly Put[]): Refusal | undefined {
  // A table that lets go of its source is a table like any other from then on.
  const freed = new Set(
    puts.flatMap(({ at, after }) => (after === null && /^tables\/[^/]+\/source$/.test(at) ? [at] : [])),
  )
  for (const { at, before, after } of puts) {
    const [top, id = '', part, item = '', inside, field = ''] = at.split('/')
    if (top === 'forms' && inside === undefined && part === undefined && before === null) {
      const table = base.tables[(after as unknown as { readonly table: string }).table]
      if (table?.source !== undefined)
        return refuse('not_allowed', `${told(table)}, so a form cannot add records to it`)
    }
    const table = top === 'tables' ? base.tables[id] : undefined
    if (table?.source === undefined || freed.has(`tables/${id}/source`)) continue
    if (part === 'source') return refuse('not_allowed', `${told(table)}. Only the sync itself changes where from`)
    if (part === 'records' && (inside === undefined || inside === 'order'))
      return refuse('not_allowed', `${told(table)}. Add, move and delete its records there`)
    if (part === 'records' && inside === 'values' && isMarked(table.fields[field]))
      return refuse(
        'not_allowed',
        `${told(table)}. Change ${table.fields[field]?.name} there, or add a field of your own`,
      )
    if (part !== 'fields' || inside === 'order') continue
    const was = table.fields[item],
      next = inside === undefined ? (after as unknown as Field | null) : null
    // A field that comes from there can stand elsewhere in the table, and nothing more.
    if (isMarked(was) && !(next !== null && same(placeless(was), placeless(next))))
      return refuse('not_allowed', `${told(table)}. Change the field ${was?.name} there`)
    if (was === undefined && isMarked(next ?? undefined))
      return refuse('not_allowed', `${told(table)}. Its fields come back when they are there again`)
  }
  return undefined
}
const told = ({ name, source }: Table): string => `${name} is filled from ${source?.name}`
const isMarked = (field: Field | undefined): boolean => field?.synced === true
const placeless = (field: Field | undefined): Json => ({ ...field, order: 0 }) as unknown as Json
