import { z } from 'zod'
import { linked } from '../cells.ts'
import { packedFiles } from '../files.ts'
import {
  type Base,
  colors,
  type Field,
  type FieldOf,
  mostInComment,
  type Option,
  type Row,
  recordId,
  recordsOf,
  type Table,
  type Value,
} from '../model.ts'
import { makerOf } from '../people.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { type Json, type Put, same } from '../tree.ts'
import { find, type NewOption, valueIn } from '../values.ts'
import { noteAi } from './ai.ts'
import {
  before,
  type Context,
  edit,
  idFor,
  key,
  last,
  ownId,
  type Puts,
  placeBefore,
  tableIn,
  tableKey,
} from './edit.ts'
import { noteChange, startsOf } from './keeping.ts'

export const mostRecords = 50_000
export const values = z
  .record(z.string(), z.json())
  .describe('Field names or IDs, each with its value. Null makes it blank')
const newOptions = z.boolean().optional().describe('Make the options of a choice that are not there yet')
export const recordKey = key.describe('The ID of a record, r_...')

export const commentText = z
  .string()
  .trim()
  .max(10_000)
  .describe('Write <@u_...> to mention a person. record_comments lists them. Can be left out if there are files')
export const commentFiles = z
  .array(z.json())
  .max(mostInComment)
  .optional()
  .describe('All files of the comment, each as record_comments gives it. add_comment_file adds a new one')
/** The files of a comment as it keeps them. Undefined for none. */
export function filesOfComment(
  text: string,
  files: readonly Json[] | undefined,
): { readonly files?: readonly string[] } | Refusal {
  const packed = packedFiles(files ?? [])
  if (packed === undefined) return refuse('invalid', 'These are no files. Write each one as record_comments gives it')
  if (packed.length > 0) return { files: packed }
  return text === '' ? refuse('invalid', 'Write something, or add a file') : {}
}

/** Options that this edit makes, collected so that each field changes once. */
function optionMaker(puts: Puts, table: Table, context: Context): NewOption {
  return (field, name) => {
    const at = `tables/${table.id}/fields/${field.id}`,
      now = puts.now(at) as unknown as FieldOf<'choice'>,
      known = now.options.find((option) => option.name.toLowerCase() === name.toLowerCase())
    if (known !== undefined) return known.id
    if (now.options.length >= 500 || name === '' || name.length > 200) return undefined
    const made: Option = {
      id: context.id('o_'),
      name,
      color: colors[(now.options.length + 1) % colors.length] ?? 'gray',
    }
    puts.set(at, { ...now, options: [...now.options, made] })
    return made.id
  }
}
export function read(
  base: Base,
  table: Table,
  given: Readonly<Record<string, Json>>,
  make: NewOption | undefined,
): readonly (readonly [Field, Value | null])[] | Refusal {
  const read: (readonly [Field, Value | null])[] = []
  for (const [key, input] of Object.entries(given)) {
    const field = find('field', table.fields, key)
    if (isRefusal(field)) return field
    const value = valueIn(base, field, input, make)
    if (isRefusal(value)) return value
    read.push([field, value])
  }
  return read
}
/** The end of a link that holds nothing is written by changing the records at the other end. */
export function linkBack(
  puts: Puts,
  field: FieldOf<'link'>,
  row: string,
  wanted: readonly string[],
  had: readonly string[],
): void {
  const at = (id: string) => `tables/${field.table}/records/${id}/values/${field.mirror}`
  for (const id of new Set([...wanted, ...had])) {
    const now = puts.now(at(id)),
      list = Array.isArray(now) ? (now as readonly string[]) : [],
      next = wanted.includes(id) ? (list.includes(row) ? list : [...list, row]) : list.filter((one) => one !== row)
    puts.set(at(id), next.length === 0 ? null : next)
  }
}
export function writeValues(
  puts: Puts,
  table: Table,
  row: Row,
  given: Readonly<Record<string, Json>>,
  make: NewOption | undefined,
  context: Context,
): Refusal | undefined {
  const all = read(puts.base, table, given, make),
    changed: string[] = []
  if (isRefusal(all)) return all
  for (const [field, value] of all) {
    if (field.kind === 'link' && !field.holds) {
      const had = linked(puts.base, field, row),
        wanted: readonly string[] = Array.isArray(value) ? value : []
      if (wanted.length !== had.length || wanted.some((id) => !had.includes(id))) changed.push(field.id)
      linkBack(puts, field, row.id, wanted, had)
      continue
    }
    const at = `tables/${table.id}/records/${row.id}/values/${field.id}`
    if (!same(puts.now(at), value)) changed.push(field.id)
    puts.set(at, value)
    if (context.isAi === true) noteAi(puts, table.id, row.id, field.id, value)
  }
  noteChange(puts, table, row.id, changed, context)
  return undefined
}

export const recordEdits = [
  edit(
    {
      name: 'addRecords',
      says: 'Add records. Write choices by name, and links as record IDs or names',
      example: { table: 'People', records: [{ values: { Name: 'Ada Lovelace', Stage: 'Lead' } }] },
    },
    {
      table: tableKey,
      records: z
        .array(z.strictObject({ id: ownId, values }))
        .min(1)
        .max(5_000),
      newOptions,
      before,
    },
    (puts, input, context) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const rows = recordsOf(table)
      if (rows.length + input.records.length > mostRecords)
        return refuse('too_large', `A table holds at most ${mostRecords} records`)
      const make = input.newOptions === true ? optionMaker(puts, table, context) : undefined,
        ids: string[] = [],
        taken: Record<string, true> = {}
      let number = rows.reduce((most, row) => Math.max(most, row.number), 0)
      for (const { id: given } of input.records) {
        const id = idFor(given, recordId, 'r_', table.records, context)
        if (isRefusal(id)) return id
        if (taken[id] === true) return refuse('invalid', `${id} is there twice`)
        taken[id] = true
        ids.push(id)
      }
      const orders =
        input.before === undefined || input.before === null
          ? undefined
          : placeBefore([...rows, ...ids.map((id) => ({ id, order: 0 }))], ids, input.before)
      if (isRefusal(orders)) return orders
      const end = last(rows),
        starts = startsOf(puts, table, context),
        maker = makerOf(puts.base, context)
      for (const [index, { values }] of input.records.entries()) {
        const all = read(puts.base, table, values, make),
          id = ids[index] ?? ''
        if (isRefusal(all)) return all
        const kept: Record<string, Value> = {}
        for (const [field, value] of all) {
          if (value === null) continue
          if (field.kind === 'link' && !field.holds) linkBack(puts, field, id, value as readonly string[], [])
          else kept[field.id] = value
        }
        for (const [field, value] of starts) if (!all.some(([{ id }]) => id === field)) kept[field] = value
        puts.set(`tables/${table.id}/records/${id}`, {
          id,
          order: orders?.get(id) ?? end + index,
          number: ++number,
          at: context.now,
          ...maker,
          values: kept,
        })
      }
      for (const [id, order] of orders ?? [])
        if (taken[id] !== true) puts.set(`tables/${table.id}/records/${id}/order`, order)
      return undefined
    },
  ),
  edit(
    {
      name: 'setValues',
      says: 'Change values of records. Fields that are not named stay as they are',
      example: { table: 'People', records: [{ id: 'r_1', values: { Stage: 'Customer' } }] },
    },
    {
      table: tableKey,
      records: z
        .array(z.strictObject({ id: recordKey, values }))
        .min(1)
        .max(5_000),
      newOptions,
    },
    (puts, input, context) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const make = input.newOptions === true ? optionMaker(puts, table, context) : undefined
      for (const { id, values } of input.records) {
        const row = table.records[id]
        if (row === undefined) return refuse('not_there', `There is no record ${id} in ${table.name}`)
        const no = writeValues(puts, table, row, values, make, context)
        if (no !== undefined) return no
      }
      return undefined
    },
  ),
  edit(
    {
      name: 'moveRecords',
      says: 'Put records before another one, or last',
      example: { table: 'People', records: ['r_2'], before: 'r_1' },
    },
    { table: tableKey, records: z.array(recordKey).min(1).max(1_000), before: before.unwrap() },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const missing = input.records.find((id) => table.records[id] === undefined)
      if (missing !== undefined) return refuse('not_there', `There is no record ${missing} in ${table.name}`)
      const orders = placeBefore(recordsOf(table), [...new Set(input.records)], input.before)
      if (isRefusal(orders)) return orders
      for (const [id, order] of orders) puts.set(`tables/${table.id}/records/${id}/order`, order)
      return undefined
    },
  ),
  edit(
    { name: 'deleteRecords', says: 'Delete records', example: { table: 'People', records: ['r_1'] } },
    { table: tableKey, records: z.array(recordKey).min(1).max(5_000) },
    (puts, input) => {
      const { base } = puts,
        table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      const gone = new Set(input.records)
      for (const id of gone) {
        if (table.records[id] === undefined) return refuse('not_there', `There is no record ${id} in ${table.name}`)
        puts.set(`tables/${table.id}/records/${id}`, null)
      }
      for (const comment of Object.values(base.comments))
        if (comment.table === table.id && gone.has(comment.record)) puts.set(`comments/${comment.id}`, null)
      return undefined
    },
  ),
  edit(
    {
      name: 'addComment',
      says: 'Comment on a record',
      role: 'commenter',
      example: { table: 'People', record: 'r_1', text: 'Called today, wants a quote' },
    },
    {
      table: tableKey,
      record: recordKey,
      text: commentText.default(''),
      files: commentFiles,
      replyTo: key.optional().describe('A comment to answer'),
    },
    (puts, input, context) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      if (table.records[input.record] === undefined)
        return refuse('not_there', `There is no record ${input.record} in ${table.name}`)
      const above = input.replyTo === undefined ? undefined : puts.base.comments[input.replyTo]
      if (input.replyTo !== undefined && (above?.table !== table.id || above.record !== input.record))
        return refuse('not_there', 'The comment to answer is not on this record')
      const files = filesOfComment(input.text, input.files)
      if (isRefusal(files)) return files
      const id = context.id('c_')
      const { by, byName, now } = context
      puts.set(`comments/${id}`, {
        id,
        table: table.id,
        record: input.record,
        by,
        byName,
        at: now,
        text: input.text,
        ...files,
        done: false,
        // Threads are one level deep: an answer to an answer joins the same thread.
        ...(above === undefined ? {} : { replyTo: above.replyTo ?? above.id }),
      })
      return undefined
    },
  ),
  edit(
    {
      name: 'setCommentDone',
      says: 'Mark a comment as done, or open it again',
      role: 'commenter',
      example: { comment: 'c_1', done: true },
    },
    { comment: key, done: z.boolean() },
    (puts, { comment, done }) => {
      if (puts.base.comments[comment] === undefined) return refuse('not_there', 'There is no such comment')
      puts.set(`comments/${comment}/done`, done)
      return undefined
    },
  ),
  edit(
    {
      name: 'deleteComment',
      says: 'Delete your own comment. Owners can delete any',
      role: 'commenter',
      example: { comment: 'c_1' },
    },
    { comment: key },
    (puts, { comment }, context) => {
      const found = puts.base.comments[comment]
      if (found === undefined) return refuse('not_there', 'There is no such comment')
      if (found.by !== context.by && !context.isOwner)
        return refuse('not_allowed', `${found.byName} wrote this comment`)
      puts.set(`comments/${comment}`, null)
      return undefined
    },
  ),
]

const named = new Map(recordEdits.map((one) => [one.name, one]))
/** Adding or writing records as one step of a larger edit. */
export const recordStep =
  (name: 'addRecords' | 'setValues', input: object, context: Context) =>
  (now: Base): readonly Put[] | Refusal =>
    named.get(name)?.run(now, input, context) ?? []
