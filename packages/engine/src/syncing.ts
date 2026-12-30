import type { Done } from './change.ts'
import { fieldFor, headingsOf, mostColumns, readCsv } from './csv.ts'
import { freeName } from './edits/copies.ts'
import { last, Puts } from './edits/edit.ts'
import { mostRecords } from './edits/records.ts'
import { mostFields, mostTables } from './edits/tables.ts'
import {
  type Base,
  colors,
  emptyBase,
  type Field,
  type FieldOf,
  fieldsOf,
  inOrder,
  type Option,
  type Row,
  recordsOf,
  type Source,
  type Table,
  type Value,
} from './model.ts'
import { decimalSignOf } from './numbers.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import { apply, type Json, same } from './tree.ts'
import { valueIn } from './values.ts'

/** What a source holds now, as a table of plain fields. Its IDs are the same each time, and match what is here. */
export type Incoming = Pick<Table, 'fields' | 'records'>
interface When {
  readonly now: string
  /** Who the records note as their maker. */
  readonly by: string
}
/** Text that always gives the same ID. */
function idOf(prefix: string, text: string): string {
  let ids = ''
  for (const seed of [0x811c9dc5, 0x9e3779b9, 0x85ebca6b]) {
    let hash = seed
    for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 16_777_619)
    hash = Math.imul(hash ^ (hash >>> 16), 2_246_822_507)
    ids += ((hash ^ (hash >>> 13)) >>> 0).toString(36).padStart(7, '0')
  }
  return `${prefix}${ids}`
}

/** A new table that a source fills. */
export function tableFrom(
  base: Base,
  { id, view, name }: { readonly id: string; readonly view: string; readonly name: string },
  incoming: Incoming,
  source: Source,
  when: When,
): Done | Refusal {
  const tables = inOrder(base.tables)
  if (tables.length >= mostTables) return refuse('too_large', `A base holds at most ${mostTables} tables`)
  if (tables.some((one) => one.name.toLowerCase() === name.toLowerCase()))
    return refuse('invalid', `There is a table called "${name}" already`)
  const puts = new Puts(base)
  puts.set(`tables/${id}`, {
    id,
    name,
    order: last(tables),
    fields: {},
    records: {},
    views: { [view]: { id: view, name: 'All records', order: 1, kind: 'grid', sorts: [], hidden: [], widths: {} } },
    source,
  })
  const empty = apply(base, puts.done())
  if (isRefusal(empty)) return empty
  const filled = broughtIn(empty, id, incoming, source, when),
    table = isRefusal(filled) ? undefined : filled.base.tables[id]
  if (isRefusal(filled) || table === undefined) return isRefusal(filled) ? filled : refuse('invalid', 'Nothing came')
  // One step, so that history and undo have a table and not each of its records.
  const whole = [{ at: `tables/${id}`, before: null, after: table as unknown as Json }]
  return { base: filled.base, puts: whole }
}

/**
 * The steps that bring a table up to what its source holds now. Records and fields are matched by their IDs.
 * Fields of the table's own, and what they hold, stay as they are.
 */
export function broughtIn(
  base: Base,
  tableId: string,
  incoming: Incoming,
  source: Source,
  { now, by }: When,
): Done | Refusal {
  const table = base.tables[tableId]
  if (table?.source === undefined) return refuse('not_there', 'The table is no longer filled from elsewhere')
  const at = `tables/${tableId}`,
    puts = new Puts(base),
    coming = fieldsOf(incoming as Table),
    rows = recordsOf(incoming as Table)
  if (rows.length > mostRecords) return refuse('too_large', `A table holds at most ${mostRecords} records`)
  puts.set(`${at}/source`, source)

  const gone = Object.values(table.fields).filter(
      ({ id, synced }) => synced === true && incoming.fields[id] === undefined,
    ),
    stays = fieldsOf(table).filter((field) => incoming.fields[field.id] === undefined && !gone.includes(field))
  if (stays.length + coming.length > mostFields)
    return refuse('too_large', `A table holds at most ${mostFields} fields`)
  for (const { id } of gone) puts.set(`${at}/fields/${id}`, null)
  const named: Field[] = [...stays]
  let order = last(fieldsOf(table))
  for (const field of coming) {
    const old = table.fields[field.id],
      next = {
        ...withOldOptions(field, old),
        name: freeName(named, field.name),
        order: old?.order ?? order++,
        synced: true as const,
      }
    named.push(next)
    puts.set(`${at}/fields/${field.id}`, next)
  }

  const places = placed(table, rows)
  let number = Object.values(table.records).reduce((most, row) => Math.max(most, row.number), 0)
  for (const row of rows) {
    const old = table.records[row.id],
      place = `${at}/records/${row.id}`,
      order = places.get(row.id) ?? 0
    if (old === undefined) {
      puts.set(place, { id: row.id, order, number: ++number, at: now, by, values: row.values })
      continue
    }
    if (old.order !== order) puts.set(`${place}/order`, order)
    let isChanged = false
    for (const { id } of [...coming, ...gone]) {
      const value = row.values[id]
      if (same(old.values[id] as Json | undefined, value as Json | undefined)) continue
      puts.set(`${place}/values/${id}`, value ?? null)
      isChanged = true
    }
    if (isChanged) puts.set(`${place}/changed`, { at: now, by })
  }
  if (source.keeps !== true) {
    const left = new Set(Object.keys(table.records).filter((id) => incoming.records[id] === undefined))
    for (const id of left) puts.set(`${at}/records/${id}`, null)
    if (left.size > 0)
      for (const comment of Object.values(base.comments))
        if (comment.table === tableId && left.has(comment.record)) puts.set(`comments/${comment.id}`, null)
  }
  const done = puts.done()
  if (done.length === 0) return refuse('no_change', 'Nothing has changed there')
  const next = apply(base, done)
  return isRefusal(next) ? next : { base: next, puts: done }
}
/** An option that no record has there any more may still be in a filter here. */
function withOldOptions(field: Field, old: Field | undefined): Field {
  if ((field.kind !== 'choice' && field.kind !== 'choices') || (old?.kind !== 'choice' && old?.kind !== 'choices'))
    return field
  const left = old.options.filter(({ id }) => !field.options.some((option) => option.id === id))
  return { ...field, options: [...field.options, ...left].slice(0, 500) }
}

/** The order of each record. As many as can keep theirs do, so that one that moves is one step and not all of them. */
function placed(table: Table, rows: readonly Row[]): ReadonlyMap<string, number> {
  const known = rows.flatMap(({ id }) => table.records[id] ?? []),
    kept = rising(known.map(({ order }) => order)).map((at) => known[at]?.id ?? ''),
    stays = new Set(kept),
    places = new Map<string, number>()
  let low: number | undefined,
    open: string[] = []
  const fill = (high: number | undefined): boolean => {
    const from = low ?? (high === undefined ? 0 : high - open.length - 1),
      step = high === undefined ? 1 : (high - from) / (open.length + 1)
    for (const [index, id] of open.entries()) places.set(id, from + step * (index + 1))
    const isFine = open.length === 0 || step > 1e-7
    open = []
    return isFine
  }
  let hasRoom = true
  for (const { id } of rows) {
    const order = stays.has(id) ? table.records[id]?.order : undefined
    if (order === undefined) {
      open.push(id)
      continue
    }
    hasRoom = fill(order) && hasRoom
    places.set(id, order)
    low = order
  }
  hasRoom = fill(undefined) && hasRoom
  return hasRoom ? places : new Map(rows.map(({ id }, index) => [id, index + 1]))
}
/** The places of the longest run of numbers that only goes up. */
function rising(numbers: readonly number[]): readonly number[] {
  const ends: number[] = [],
    before: number[] = []
  for (const [at, number] of numbers.entries()) {
    let from = 0,
      to = ends.length
    while (from < to) {
      const middle = (from + to) >> 1
      if ((numbers[ends[middle] ?? 0] ?? 0) < number) from = middle + 1
      else to = middle
    }
    before[at] = from === 0 ? -1 : (ends[from - 1] ?? -1)
    ends[from] = at
  }
  const run: number[] = []
  for (let at = ends.at(-1) ?? -1; at >= 0; at = before[at] ?? -1) run.push(at)
  return run.reverse()
}

/**
 * Text with commas as what a source holds. The kinds that fit the first time stay, until something no longer fits.
 * Records are matched by one column, the first if none is named. `zone` is the time zone of the base it comes into.
 */
export function incomingCsv(text: string, match: string | undefined, was?: Table, zone?: string): Incoming | Refusal {
  const [first, ...lines] = readCsv(text)
  if (first === undefined) return refuse('invalid', 'There is nothing in this file')
  if (first.length > mostColumns) return refuse('too_large', `A file can have at most ${mostColumns} columns`)
  if (lines.length > mostRecords) return refuse('too_large', `A table holds at most ${mostRecords} records`)
  const headings = headingsOf(first, first.length),
    key = match === undefined ? 0 : headings.findIndex((one) => one.toLowerCase() === match.trim().toLowerCase())
  if (key < 0)
    return refuse(
      'not_there',
      `There is no column "${match}" in this file. There are ${headings.slice(0, 30).join(', ')}`,
    )
  const seen = new Map<string, number>()
  const ids = lines.map((line) => {
    const value = (line[key] ?? '').trim(),
      count = (seen.get(value) ?? 0) + 1
    seen.set(value, count)
    return idOf('r_', count === 1 ? value : `${value}\n${count}`)
  })
  const fields: Record<string, Field> = {},
    values = lines.map((): Record<string, Value> => ({}))
  for (const [column, name] of headings.entries()) {
    const id = idOf('f_', name.toLowerCase()),
      cells = lines.map((line) => line[column] ?? ''),
      old = was?.fields[id],
      // A column that was blank so far says nothing about its kind.
      isKnown = old !== undefined && Object.values(was?.records ?? {}).some((row) => row.values[id] !== undefined)
    const about = { id, name, order: column + 1 },
      guess = guessed(about, cells, column === 0)
    const read =
      (isKnown && old !== undefined ? columnRead(likeOld(old, guess, about), cells, zone) : undefined) ??
      (isKnown ? undefined : columnRead(guess, cells, zone)) ??
      columnRead({ ...about, kind: cells.some((cell) => cell.includes('\n')) ? 'long' : 'text' }, cells, zone)
    if (read === undefined) return refuse('too_large', `The column "${name}" has a text that is too long`)
    fields[id] = read.field
    for (const [index, value] of read.values.entries()) {
      const row = values[index]
      if (row !== undefined && value !== null) row[id] = value
    }
  }
  const records = ids.map(
    (id, index): Row => ({ id, order: index + 1, number: index + 1, at: '', by: '', values: values[index] ?? {} }),
  )
  return { fields, records: Object.fromEntries(records.map((row) => [row.id, row])) }
}
type About = Pick<Field, 'id' | 'name' | 'order'>
function guessed(about: About, cells: readonly string[], isFirst: boolean): Field {
  const guess = fieldFor(about.name, cells, false, isFirst)
  switch (guess.kind) {
    case 'number':
      return {
        ...about,
        kind: 'number',
        format: 'plain',
        decimals: 'decimals' in guess ? (guess.decimals ?? 0) : 0,
        symbol: '',
      }
    case 'date':
      return { ...about, kind: 'date', time: 'time' in guess && guess.time === true }
    case 'choice':
      return { ...about, kind: 'choice', options: [] }
    case 'checkbox':
    case 'email':
    case 'url':
    case 'long':
      return { ...about, kind: guess.kind }
    default:
      return { ...about, kind: 'text' }
  }
}
/** The field as it was, with room for longer decimals and for times of day. */
function likeOld({ synced: _synced, ...old }: Field, guess: Field, about: About): Field {
  const field = { ...old, ...about } as Field
  if (field.kind === 'number' && guess.kind === 'number')
    return { ...field, decimals: Math.max(field.decimals, guess.decimals) }
  return field.kind === 'date' && guess.kind === 'date' ? { ...field, time: field.time || guess.time } : field
}
/** Every cell of a column as the field keeps it. Undefined if one of them does not fit. */
function columnRead(
  given: Field,
  cells: readonly string[],
  zone: string | undefined,
): { readonly field: Field; readonly values: readonly (Value | null)[] } | undefined {
  let field = given
  const make = (_field: unknown, name: string): string | undefined => {
    const { options } = field as FieldOf<'choice'>,
      known = options.find((option) => option.name.toLowerCase() === name.toLowerCase())
    if (known !== undefined) return known.id
    if (options.length >= 500 || name.length > 200) return undefined
    const option: Option = {
      id: idOf('o_', name.toLowerCase()),
      name,
      color: colors[(options.length + 1) % colors.length] ?? 'gray',
    }
    field = { ...(field as FieldOf<'choice'>), options: [...options, option] }
    return option.id
  }
  const values: (Value | null)[] = [],
    sign = decimalSignOf(cells),
    base = zone === undefined ? emptyBase : { ...emptyBase, zone }
  for (const cell of cells) {
    const isBlank = cell.trim() === '',
      value = isBlank ? null : valueIn(base, field, cell, make, sign)
    if (isRefusal(value)) return undefined
    values.push(value)
  }
  return { field, values }
}
