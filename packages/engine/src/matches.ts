import { type Cell, cell, textOf } from './cells.ts'
import { type Base, type Field, isWorkedOut, type Row, recordsOf, type Table, type Value } from './model.ts'
import { type Refusal, refuse } from './refusal.ts'

const keyOf = (cells: readonly Cell[]): string =>
  JSON.stringify(cells.map((value) => (Array.isArray(value) ? [...value].sort() : (value ?? null))))

/**
 * Records with the same values in all of these fields, in groups of two or more. Loose leaves out case and
 * spaces. Records that are blank in every one of the fields are not each other's duplicates.
 */
export function duplicates(
  base: Base,
  table: Table,
  rows: readonly Row[],
  fields: readonly Field[],
  isLoose = false,
): readonly (readonly Row[])[] {
  const found = new Map<string, Row[]>()
  for (const row of rows) {
    const cells = fields.map((field) => {
      const value = cell(base, table, row, field)
      return isLoose ? textOf(base, field, value, table).toLowerCase().replaceAll(/\s/g, '') || undefined : value
    })
    if (cells.every((value) => value === undefined)) continue
    const key = keyOf(cells),
      group = found.get(key)
    if (group === undefined) found.set(key, [row])
    else group.push(row)
  }
  return [...found.values()].filter((group) => group.length > 1)
}

/** What a field keeps for each field ID, as valueIn reads it. */
export type Given = Readonly<Record<string, Value | null | undefined>>
/**
 * Finds the one record whose values in one to three fields are the given ones, for adding or updating records
 * from elsewhere. It looks through the table once, and then answers for as many records as there are.
 */
export function matcher(
  base: Base,
  table: Table,
  fields: readonly Field[],
): ((given: Given) => Row | undefined | Refusal) | Refusal {
  if (fields.length < 1 || fields.length > 3 || new Set(fields).size !== fields.length)
    return refuse('invalid', 'Match by one to three different fields')
  const wrong = fields.find((field) => isWorkedOut(field) || field.kind === 'link' || field.kind === 'signature')
  if (wrong !== undefined) return refuse('invalid', `Records cannot be matched by ${wrong.name}`)
  const names = fields.map(({ name }) => name).join(' and '),
    known = new Map<string, Row[]>()
  for (const row of recordsOf(table)) {
    const key = keyOf(fields.map((field) => cell(base, table, row, field))),
      same = known.get(key)
    if (same === undefined) known.set(key, [row])
    else same.push(row)
  }
  return (given) => {
    const cells = fields.map(({ id }) => given[id] ?? undefined)
    if (cells.every((value) => value === undefined)) return refuse('invalid', `Give ${names} to match by`)
    const [only, other] = known.get(keyOf(cells)) ?? []
    return other === undefined
      ? only
      : refuse('invalid', `More than one record in ${table.name} has this ${names}: ${only?.id} and ${other.id}`)
  }
}
