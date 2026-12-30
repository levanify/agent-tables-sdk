import { type Cell, cell, textOf } from './cells.ts'
import { idsFrom, type RawEdit, request } from './change.ts'
import { batch, fieldFor, headingsOf, type Input, isBlank } from './csv.ts'
import { isUnique, keyOfUnique } from './edits/limits.ts'
import { mostRecords } from './edits/records.ts'
import {
  type Base,
  type Field,
  type FieldOf,
  fieldsOf,
  isWorkedOut,
  type Row,
  recordsOf,
  type Table,
  type Value,
} from './model.ts'
import { type DecimalSign, decimalSignOf } from './numbers.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import { type Json, same } from './tree.ts'
import { find, type NewOption, valueIn } from './values.ts'

/** Where a column of a file goes: nowhere, into a field, or into a new field. */
export type Column =
  | undefined
  | { readonly field: string }
  | { readonly make: { readonly name: string; readonly kind: Field['kind']; readonly [part: string]: unknown } }
export interface Problem {
  /** The line of the file, with the headings as line 1. */
  readonly line: number
  readonly field: string
  readonly message: string
}
export interface Imported {
  readonly edits: readonly RawEdit[]
  readonly added: number
  readonly changed: number
  /** Records that were found and hold all of it already. */
  readonly same: number
  /** Cells that do not fit are left out, and lines that fit several records are skipped. */
  readonly problems: readonly Problem[]
}

/** Which field each column goes to: the one with the same name, if a person may write it. */
export function columnsFor(table: Table, headings: readonly Input[]): readonly Column[] {
  const free = fieldsOf(table).filter(
    (field) => !isWorkedOut(field) && field.kind !== 'files' && field.kind !== 'signature',
  )
  return headings.map((heading) => {
    const at = free.findIndex(({ name }) => name.toLowerCase() === String(heading).trim().toLowerCase()),
      [field] = at < 0 ? [] : free.splice(at, 1)
    return field === undefined ? undefined : { field: field.id }
  })
}
/** A new field that fits one column of a file. */
export function columnMade(table: Table, rows: readonly (readonly Input[])[], at: number, isTyped: boolean): Column {
  const [headings = [], ...rest] = rows,
    heading = headingsOf(headings, Math.max(headings.length, at + 1))[at] ?? '',
    fields = fieldsOf(table).map(({ name }) => name),
    names = headingsOf([...fields, heading], fields.length + 1),
    values = rest.map((row) => row[at] ?? '')
  return { make: fieldFor(names.at(-1) ?? '', values, isTyped, false) }
}

/** Options are made by the edit itself. Until then a new one is known by its name. */
const makeOption: NewOption = (_field, name) => (name === '' || name.length > 200 ? undefined : `new ${name}`)
function linksIn(base: Base, field: FieldOf<'link'>, input: Input): ReturnType<typeof valueIn> {
  const text = String(input),
    whole = valueIn(base, field, text)
  if (!isRefusal(whole) || !text.includes(',')) return whole
  // Several names in one cell, the way a table is exported.
  const parts = text.split(',').flatMap((part) => part.trim() || [])
  return valueIn(base, field, parts)
}

/**
 * The edits that bring rows of a file into a table that is there already. The first row has the headings.
 * With `match`, a row whose value in that field is found in the table changes that record, and only where the
 * file has something: a blank cell leaves what is there.
 */
export function importInto(
  base: Base,
  tableKey: string,
  [, ...rows]: readonly (readonly Input[])[],
  columns: readonly Column[],
  match?: string,
): Imported | Refusal {
  const found = find('table', base.tables, tableKey)
  if (isRefusal(found)) return found
  const makes: RawEdit[] = columns.flatMap((column) =>
    column !== undefined && 'make' in column ? [{ edit: 'addField', table: found.id, field: column.make }] : [],
  )
  // The new fields are tried on a copy. Their IDs differ from the ones they get, so edits go by their names.
  const context = { id: idsFrom('import'), by: '', byName: '', isOwner: false, now: '' },
    ready = makes.length === 0 ? { base } : request(base, makes, context, 'editor')
  if (isRefusal(ready)) return ready
  const table = ready.base.tables[found.id] ?? found
  const fields: (Field | undefined)[] = []
  for (const column of columns) {
    if (column === undefined) {
      fields.push(undefined)
      continue
    }
    const field = find('field', table.fields, 'make' in column ? column.make.name : column.field)
    if (isRefusal(field)) return field
    if (isWorkedOut(field)) return refuse('invalid', `${field.name} is worked out by itself and cannot be written`)
    if (field.kind === 'files')
      return refuse('invalid', `${field.name} holds files, which a table of text cannot bring`)
    if (fields.includes(field)) return refuse('invalid', `Two columns go to ${field.name}`)
    fields.push(field)
  }
  if (!fields.some((field) => field !== undefined)) return refuse('invalid', 'Choose a field for at least one column')
  const by = match === undefined ? undefined : find('field', table.fields, match)
  if (isRefusal(by)) return by
  if (by !== undefined && !fields.includes(by))
    return refuse('invalid', `To match on ${by.name}, a column has to go to it`)

  const keyOf = (value: Cell): string => (by === undefined ? '' : textKey(ready.base, table, by, value))
  const known = new Map<string, Row | 'several'>()
  if (by !== undefined)
    for (const row of recordsOf(table)) {
      const key = keyOf(cell(ready.base, table, row, by))
      if (key !== '') known.set(key, known.has(key) ? 'several' : row)
    }
  const problems: Problem[] = [],
    added: Record<string, Json>[] = [],
    changed = new Map<string, Record<string, Json>>(),
    fresh = new Map<string, Record<string, Json>>()
  const untouched = new Set<string>()
  // The same names come again and again, and finding a record by its name is slow.
  const linked = new Map<string, ReturnType<typeof valueIn>>()
  const signs = fields.map((_field, at) => decimalSignOf(rows.map((row) => row[at])))
  const read = (field: Field, input: Input, sign: DecimalSign | undefined) => {
    if (field.kind === 'choice' || field.kind === 'choices')
      return valueIn(ready.base, field, String(input), makeOption)
    if (field.kind !== 'link') return valueIn(ready.base, field, input, undefined, sign)
    const key = `${field.id} ${String(input)}`
    let value = linked.get(key)
    if (value === undefined) {
      value = linksIn(ready.base, field, input)
      linked.set(key, value)
    }
    return value
  }
  // Whose each value is, in the fields where no two records may have the same.
  const owners = new Map(
    fields.flatMap((field) => {
      if (field === undefined || !isUnique(field)) return []
      const held = recordsOf(table).flatMap(({ id, values }) => {
        const value = values[field.id]
        return value === undefined ? [] : [[keyOfUnique(field, value), id] as const]
      })
      return [[field.id, new Map<string, unknown>(held)] as const]
    }),
  )
  /** Leaves out the values that another record has. */
  const keepUnique = (line: number, owner: unknown, values: Record<string, Json>, writes: Record<string, Json>) => {
    for (const [id, taken] of owners) {
      const field = table.fields[id],
        value = values[id]
      if (field === undefined || value === undefined || value === null) continue
      const key = keyOfUnique(field, value as Value)
      if (!taken.has(key)) taken.set(key, owner)
      else if (taken.get(key) !== owner) {
        problems.push({ line, field: field.name, message: `Another record has "${String(value).slice(0, 100)}"` })
        delete values[id]
        delete writes[makes.length === 0 ? id : field.name]
      }
    }
  }
  for (const [index, row] of rows.entries()) {
    const line = index + 2,
      values: Record<string, Json> = {},
      writes: Record<string, Json> = {}
    for (const [at, field] of fields.entries()) {
      const input = row[at]
      if (field === undefined || input === undefined || isBlank(input)) continue
      const value = read(field, input, signs[at])
      if (isRefusal(value)) problems.push({ line, field: field.name, message: value.message })
      else if (value !== null || field.kind === 'checkbox') {
        values[field.id] = value
        // Choices go out as they were written, so that the edit can make the ones that are missing.
        writes[makes.length === 0 ? field.id : field.name] =
          field.kind === 'choice' || field.kind === 'choices' ? String(input) : value
      }
    }
    const key = by === undefined ? '' : keyOf((values[by.id] ?? undefined) as Cell),
      old = key === '' ? undefined : known.get(key)
    if (old === 'several') {
      problems.push({ line, field: by?.name ?? '', message: `More than one record has "${String(key)}"` })
      continue
    }
    if (old === undefined) {
      const earlier = key === '' ? undefined : fresh.get(key)
      keepUnique(line, earlier ?? writes, values, writes)
      if (earlier !== undefined) Object.assign(earlier, writes)
      else if (Object.keys(writes).length > 0) {
        added.push(writes)
        if (key !== '') fresh.set(key, writes)
      }
      continue
    }
    keepUnique(line, old.id, values, writes)
    const isNew = Object.entries(values).some(([id, value]) => {
      const field = table.fields[id]
      return field !== undefined && !same((cell(ready.base, table, old, field) ?? null) as Json, value)
    })
    if (isNew || changed.has(old.id)) {
      changed.set(old.id, { ...changed.get(old.id), ...writes })
      untouched.delete(old.id)
    } else untouched.add(old.id)
  }
  if (recordsOf(table).length + added.length > mostRecords)
    return refuse('too_large', `A table holds at most ${mostRecords} records`)
  const edits: RawEdit[] = added.length + changed.size === 0 ? [] : [...makes],
    updates = [...changed].map(([id, values]) => ({ id, values }))
  for (let at = 0; at < updates.length; at += batch)
    edits.push({ edit: 'setValues', table: table.id, records: updates.slice(at, at + batch), newOptions: true })
  for (let at = 0; at < added.length; at += batch)
    edits.push({
      edit: 'addRecords',
      table: table.id,
      records: added.slice(at, at + batch).map((values) => ({ values })),
      newOptions: true,
    })
  return { edits, added: added.length, changed: changed.size, same: untouched.size, problems }
}
const textKey = (base: Base, table: Table, field: Field, value: Cell): string =>
  (typeof value === 'number' ? String(value) : textOf(base, field, value, table)).trim().toLowerCase()
