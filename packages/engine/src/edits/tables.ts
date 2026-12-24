import { z } from 'zod'
import { cell, textOf } from '../cells.ts'
import { parseFormula, renameFields } from '../formula.ts'
import {
  type Base,
  color,
  colors,
  type Field,
  type FieldOf,
  fieldId,
  fieldsOf,
  how,
  inOrder,
  isWorkedOut,
  kinds,
  name,
  numberFormat,
  type Option,
  optionId,
  recordsOf,
  type Table,
  tableId,
} from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import type { Put } from '../tree.ts'
import { find, valueIn } from '../values.ts'
import {
  before,
  type Context,
  chain,
  edit,
  fieldKey,
  idFor,
  last,
  ownId,
  Puts,
  placeBefore,
  tableIn,
  tableKey,
} from './edit.ts'

const mostFields = 200
const optionInput = z.union([name, z.strictObject({ id: optionId.optional(), name, color: color.optional() })])
const parts = {
  options: z.array(optionInput).max(500).optional().describe('choice and choices: what can be chosen, as names'),
  table: tableKey.optional().describe('link: the table it links to'),
  link: fieldKey.optional().describe('rollup: the link field of this table to follow'),
  field: fieldKey.optional().describe('rollup: the field of the linked records to take'),
  how: how.optional().describe('rollup: how to take them together'),
  formula: z.string().max(2_000).optional().describe('formula: such as IF({Paid}, "done", {Total} - {Deposit})'),
  format: numberFormat.optional(),
  decimals: z.int().min(0).max(8).optional(),
  symbol: z.string().max(5).optional().describe('number as money: such as $'),
  time: z.boolean().optional().describe('date: whether it has a time'),
}
const kind = z.enum(kinds as readonly [Field['kind'], ...Field['kind'][]])
export const fieldInput = z.strictObject({ id: ownId, name, kind, ...parts })
type FieldInput = Partial<z.output<typeof fieldInput>> & Pick<z.output<typeof fieldInput>, 'name' | 'kind'>

function optionsFrom(
  given: readonly z.output<typeof optionInput>[],
  old: readonly Option[],
  context: Context,
): readonly Option[] | Refusal {
  const made: Option[] = []
  for (const input of given) {
    const one = typeof input === 'string' ? { name: input } : input
    const was = old.find((option) =>
      'id' in one && one.id !== undefined ? option.id === one.id : option.name.toLowerCase() === one.name.toLowerCase(),
    )
    if (made.some((option) => option.name.toLowerCase() === one.name.toLowerCase()))
      return refuse('invalid', `Two options are called "${one.name}"`)
    made.push({
      id: ('id' in one ? one.id : undefined) ?? was?.id ?? context.id('o_'),
      name: one.name,
      color:
        ('color' in one ? one.color : undefined) ?? was?.color ?? colors[(made.length + 1) % colors.length] ?? 'gray',
    })
  }
  return new Set(made.map(({ id }) => id)).size === made.length
    ? made
    : refuse('invalid', 'Two options have the same ID')
}
/** The kept form of a field, with names turned into IDs. A link needs its other half, so it is made elsewhere. */
function fieldFrom(
  base: Base,
  table: Table,
  input: FieldInput,
  about: { readonly id: string; readonly order: number },
  old: Field | undefined,
  context: Context,
): Field | Refusal {
  const shared = { id: about.id, order: about.order, name: input.name }
  switch (input.kind) {
    case 'number':
      return {
        ...shared,
        kind: 'number',
        format: input.format ?? 'plain',
        decimals: input.decimals ?? (input.format === 'money' ? 2 : 0),
        symbol: input.symbol ?? (input.format === 'money' ? '$' : ''),
      }
    case 'date':
      return { ...shared, kind: 'date', time: input.time ?? false }
    case 'choice':
    case 'choices': {
      const was = old?.kind === 'choice' || old?.kind === 'choices' ? old.options : []
      const options = input.options === undefined ? was : optionsFrom(input.options, was, context)
      return isRefusal(options) ? options : { ...shared, kind: input.kind, options }
    }
    case 'formula': {
      if (input.formula === undefined) return refuse('invalid', 'Give the formula')
      let missing: Refusal | undefined
      const formula = renameFields(input.formula, (name) => {
        const found = find('field', table.fields, name)
        if (isRefusal(found)) missing ??= found
        return isRefusal(found) ? name : found.id
      })
      const read = parseFormula(formula)
      return missing ?? (isRefusal(read) ? read : { ...shared, kind: 'formula', formula })
    }
    case 'rollup': {
      const link = find('field', table.fields, input.link ?? '')
      if (isRefusal(link)) return link
      if (link.kind !== 'link') return refuse('invalid', `${link.name} is not a link to another table`)
      const target = base.tables[link.table]
      if (target === undefined) return refuse('not_there', 'The linked table is not there')
      const how = input.how ?? 'list',
        from =
          input.field === undefined && how === 'count'
            ? fieldsOf(target)[0]
            : find('field', target.fields, input.field ?? '')
      if (from === undefined) return refuse('invalid', 'Choose a field of the linked table')
      return isRefusal(from) ? from : { ...shared, kind: 'rollup', link: link.id, field: from.id, how }
    }
    case 'link':
      return refuse('invalid', 'Make a link as a new field')
    default:
      return { ...shared, kind: input.kind }
  }
}
const at = (table: string, field: string): string => `tables/${table}/fields/${field}`
const freeName = (table: Table, wanted: string): string => {
  const taken = new Set(fieldsOf(table).map(({ name }) => name.toLowerCase()))
  let name = wanted
  for (let count = 2; taken.has(name.toLowerCase()); count++) name = `${wanted} ${count}`
  return name
}
function newField(base: Base, tableKey: string, input: FieldInput, context: Context): readonly Put[] | Refusal {
  const table = tableIn(base, tableKey)
  if (isRefusal(table)) return table
  const fields = fieldsOf(table)
  if (fields.length >= mostFields) return refuse('too_large', `A table holds at most ${mostFields} fields`)
  if (fields.some(({ name }) => name.toLowerCase() === input.name.toLowerCase()))
    return refuse('invalid', `${table.name} has a field called "${input.name}" already`)
  const id = idFor(input.id, fieldId, 'f_', table.fields, context)
  if (isRefusal(id)) return id
  const puts = new Puts(base),
    order = last(fields)
  if (input.kind !== 'link') {
    const field = fieldFrom(base, table, input, { id, order }, undefined, context)
    if (isRefusal(field)) return field
    puts.set(at(table.id, id), field)
    return puts.done()
  }
  const target = tableIn(base, input.table ?? '')
  if (isRefusal(target)) return target
  const mirror = idFor(undefined, fieldId, 'f_', { ...target.fields, [id]: true }, context)
  if (isRefusal(mirror)) return mirror
  puts.set(at(table.id, id), { id, name: input.name, order, kind: 'link', table: target.id, mirror, holds: true })
  puts.set(at(target.id, mirror), {
    id: mirror,
    name: freeName(target, target.id === table.id ? `${input.name} (back)` : table.name),
    order: last(fieldsOf(target)) + 1,
    kind: 'link',
    table: table.id,
    mirror: id,
    holds: false,
  })
  return puts.done()
}
/** Reads what every record holds again as the new kind. What does not fit becomes blank. */
function convert(puts: Puts, table: Table, old: Field, next: Field, context: Context): void {
  const { base } = puts
  let options = next.kind === 'choice' || next.kind === 'choices' ? next.options : []
  const make = (_field: Field, name: string): string | undefined => {
    if (options.length >= 200 || name === '') return undefined
    const known = options.find((option) => option.name.toLowerCase() === name.toLowerCase())
    if (known !== undefined) return known.id
    const id = context.id('o_')
    options = [
      ...options,
      { id, name: name.slice(0, 200), color: colors[(options.length + 1) % colors.length] ?? 'gray' },
    ]
    return id
  }
  for (const row of recordsOf(table)) {
    const value = cell(base, table, row, old),
      text = typeof value === 'number' ? String(value) : textOf(base, old, value, table),
      read = text === '' ? null : valueIn(base, next, text, make)
    puts.set(`tables/${table.id}/records/${row.id}/values/${next.id}`, isRefusal(read) ? null : read)
  }
  puts.set(at(table.id, next.id), next.kind === 'choice' || next.kind === 'choices' ? { ...next, options } : next)
}

export const tableEdits = [
  edit(
    {
      name: 'addTable',
      says: 'Make a table. The first field names its records. Without fields it gets one called Name',
      example: {
        id: 't_people',
        name: 'People',
        fields: [
          { name: 'Name', kind: 'text' },
          { name: 'Stage', kind: 'choice', options: ['Lead', 'Customer'] },
        ],
      },
    },
    { id: ownId, name, fields: z.array(fieldInput).min(1).max(100).optional() },
    (puts, { id: given, name, fields }, context) => {
      const { base } = puts
      if (Object.values(base.tables).some((table) => table.name.toLowerCase() === name.toLowerCase()))
        return refuse('invalid', `There is a table called "${name}" already`)
      if (Object.keys(base.tables).length >= 100) return refuse('too_large', 'A base holds at most 100 tables')
      const id = idFor(given, tableId, 't_', base.tables, context)
      if (isRefusal(id)) return id
      const view = context.id('v_')
      puts.set(`tables/${id}`, {
        id,
        name,
        order: last(inOrder(base.tables)),
        fields: {},
        records: {},
        views: { [view]: { id: view, name: 'All records', order: 1, kind: 'grid', sorts: [], hidden: [], widths: {} } },
      })
      const first: FieldInput[] = [{ name: 'Name', kind: 'text' }]
      return chain(base, [
        () => puts.done(),
        ...(fields ?? first).map((field) => (now: Base) => newField(now, id, field, context)),
      ])
    },
  ),
  edit(
    { name: 'changeTable', says: 'Rename a table or move it', example: { table: 'People', name: 'Contacts' } },
    { table: tableKey, name: name.optional(), before },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      if (input.name !== undefined) {
        const taken = Object.values(puts.base.tables).some(
          (other) => other.id !== table.id && other.name.toLowerCase() === input.name?.toLowerCase(),
        )
        if (taken) return refuse('invalid', `There is a table called "${input.name}" already`)
        puts.set(`tables/${table.id}/name`, input.name)
      }
      if (input.before !== undefined) {
        const orders = placeBefore(inOrder(puts.base.tables), [table.id], input.before)
        if (isRefusal(orders)) return orders
        for (const [id, order] of orders) puts.set(`tables/${id}/order`, order)
      }
      return undefined
    },
  ),
  edit(
    {
      name: 'deleteTable',
      says: 'Delete a table with its records, forms and workflows, and the links to it',
      example: { table: 'People' },
    },
    { table: tableKey },
    (puts, input) => {
      const { base } = puts,
        table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      puts.set(`tables/${table.id}`, null)
      for (const other of Object.values(base.tables))
        for (const field of Object.values(other.fields))
          if (other.id !== table.id && field.kind === 'link' && field.table === table.id)
            puts.set(at(other.id, field.id), null)
      for (const { id, table: of } of Object.values(base.forms)) if (of === table.id) puts.set(`forms/${id}`, null)
      for (const { id, table: of } of Object.values(base.workflows))
        if (of === table.id) puts.set(`workflows/${id}`, null)
      for (const { id, table: of } of Object.values(base.comments))
        if (of === table.id) puts.set(`comments/${id}`, null)
      return undefined
    },
  ),
  edit(
    {
      name: 'addField',
      says: 'Add a field to a table. A link also adds the other end to the table it links to',
      example: { table: 'People', field: { name: 'Company', kind: 'link', table: 'Companies' } },
    },
    { table: tableKey, field: fieldInput },
    (puts, { table, field }, context) => newField(puts.base, table, field, context),
  ),
  edit(
    {
      name: 'changeField',
      says: 'Rename, move or set up a field. A new kind reads every value again, and blanks what does not fit',
      example: { table: 'People', field: 'Stage', options: ['Lead', 'Customer', 'Former customer'] },
    },
    {
      ...parts,
      table: tableKey,
      field: fieldKey,
      from: parts.field,
      name: name.optional(),
      kind: kind.optional(),
      before,
    },
    (puts, { table: tableName, field: fieldName, from, before: target, ...input }, context) => {
      const { base } = puts,
        table = tableIn(base, tableName)
      if (isRefusal(table)) return table
      const old = find('field', table.fields, fieldName)
      if (isRefusal(old)) return old
      if (
        input.name !== undefined &&
        fieldsOf(table).some((one) => one.id !== old.id && one.name.toLowerCase() === input.name?.toLowerCase())
      )
        return refuse('invalid', `${table.name} has a field called "${input.name}" already`)
      const wanted = input.kind ?? old.kind
      if (wanted !== old.kind && (old.kind === 'link' || wanted === 'link'))
        return refuse('invalid', 'A link cannot become another kind of field, or the other way round. Add a new field')
      if (
        wanted !== old.kind &&
        isWorkedOut({ ...old, kind: wanted } as Field) &&
        fieldsOf(table)[0]?.id === old.id &&
        wanted !== 'formula'
      )
        return refuse('invalid', 'The first field names the records, so it has to hold text, a number or a formula')
      const orders = target === undefined ? undefined : placeBefore(fieldsOf(table), [old.id], target)
      if (isRefusal(orders)) return orders
      for (const [id, order] of orders ?? []) if (id !== old.id) puts.set(`${at(table.id, id)}/order`, order)
      const about = { id: old.id, order: orders?.get(old.id) ?? old.order }
      const { table: _table, ...kept } = old as Field & { readonly table?: string }
      const next =
        old.kind === 'link'
          ? { ...old, ...about, name: input.name ?? old.name }
          : fieldFrom(
              base,
              table,
              {
                ...(kept as FieldInput),
                ...(from === undefined ? {} : { field: from }),
                ...input,
                name: input.name ?? old.name,
                kind: wanted,
              } as FieldInput,
              about,
              old,
              context,
            )
      if (isRefusal(next)) return next
      const isNew = wanted !== old.kind && !isWorkedOut(next)
      if (isNew || (next.kind === 'date' && old.kind === 'date' && next.time !== old.time))
        convert(puts, table, old, next, context)
      else puts.set(at(table.id, old.id), next)
      return undefined
    },
  ),
  edit(
    {
      name: 'deleteField',
      says: 'Delete a field. Deleting a link deletes both ends',
      example: { table: 'People', field: 'Stage' },
    },
    { table: tableKey, field: fieldKey },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const field = find('field', table.fields, input.field)
      if (isRefusal(field)) return field
      if (fieldsOf(table)[0]?.id === field.id)
        return refuse('invalid', 'The first field names the records. Put another field first, and then delete this one')
      // The values stay in the records, out of sight, so undo brings everything back.
      puts.set(at(table.id, field.id), null)
      if (field.kind === 'link') puts.set(at(field.table, field.mirror), null)
      return undefined
    },
  ),
]

/** The formula with field names instead of IDs. */
export const formulaShown = (table: Table, { formula }: FieldOf<'formula'>): string =>
  renameFields(formula, (id) => table.fields[id]?.name ?? 'deleted field')
