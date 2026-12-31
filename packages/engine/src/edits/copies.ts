import { Schema } from 'effect'
import { isByAi } from '../ai.ts'
import { copiedBaselines } from '../baselines.ts'
import { linked } from '../cells.ts'
import {
  type Base,
  type Field,
  fieldId,
  fieldsOf,
  inOrder,
  name,
  recordId,
  recordsOf,
  tableId,
  type Value,
} from '../model.ts'
import { makerOf } from '../people.ts'
import { isRefusal, refuse } from '../refusal.ts'
import { list, withDefault } from '../schema.ts'
import { withoutMark, withoutSource } from '../synced.ts'
import { find } from '../values.ts'
import { copyRule } from './access.ts'
import { noteAi } from './ai.ts'
import { edit, fieldKey, idFor, last, ownId, placeBefore, tableIn, tableKey } from './edit.ts'
import { isUnique } from './limits.ts'
import { linkBack, mostRecords, recordKey } from './records.ts'
import { mostFields, mostTables } from './tables.ts'

/** The name, or the name with the first number that makes it a new one. */
export function freeName(items: readonly { readonly name: string }[], wanted: string): string {
  const taken = new Set(items.map(({ name }) => name.toLowerCase()))
  let name = wanted.slice(0, 200)
  for (let count = 2; taken.has(name.toLowerCase()); count++) name = `${wanted.slice(0, 190)} ${count}`
  return name
}
const copyName = (items: readonly { readonly name: string }[], old: string, given: string | undefined) => {
  if (given === undefined) return freeName(items, `${old.slice(0, 180)} copy`)
  return items.some(({ name }) => name.toLowerCase() === given.toLowerCase())
    ? refuse('invalid', `"${given}" is there already`)
    : given
}
/** Whether the records at the other end take one link, which the first record has already. */
const isTaken = (base: Base, field: Field): boolean => {
  const back = field.kind === 'link' ? base.tables[field.table]?.fields[field.mirror] : undefined
  return back?.kind === 'link' && back.single === true
}

export const copyEdits = [
  edit(
    {
      name: 'duplicateRecords',
      says: 'Copy records with their values and links, right after the last of them. Left out are comments, values that no two records may share, and links to records that take only one',
      example: { table: 'People', records: [{ id: 'r_1' }] },
    },
    {
      table: tableKey,
      records: list(
        Schema.Struct({ id: recordKey, as: ownId.annotate({ description: 'Your own ID for the copy' }) }),
        1_000,
        1,
      ),
    },
    (puts, input, context) => {
      const { base } = puts,
        table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      const rows = recordsOf(table),
        wanted = new Map(input.records.map(({ id, as }) => [id, as]))
      const missing = input.records.find(({ id }) => table.records[id] === undefined)
      if (missing !== undefined) return refuse('not_there', `There is no record ${missing.id} in ${table.name}`)
      if (rows.length + wanted.size > mostRecords)
        return refuse('too_large', `A table holds at most ${mostRecords} records`)
      const from = rows.filter(({ id }) => wanted.has(id)),
        ids: string[] = [],
        taken: Record<string, unknown> = { ...table.records }
      for (const { id } of from) {
        const copy = idFor(wanted.get(id), recordId, 'r_', taken, context)
        if (isRefusal(copy)) return copy
        taken[copy] = true
        ids.push(copy)
      }
      const end = rows.findLastIndex(({ id }) => wanted.has(id)),
        orders = placeBefore([...rows, ...ids.map((id) => ({ id, order: 0 }))], ids, rows[end + 1]?.id ?? null)
      if (isRefusal(orders)) return orders
      let number = rows.reduce((most, row) => Math.max(most, row.number), 0)
      for (const [index, row] of from.entries()) {
        const id = ids[index] ?? '',
          kept: Record<string, Value> = {}
        for (const field of Object.values(table.fields)) {
          if (isUnique(field) || isTaken(base, field)) continue
          if (field.kind === 'link' && !field.holds) linkBack(puts, field, id, linked(base, field, row), [])
          const value = field.kind === 'link' ? linked(base, field, row) : row.values[field.id]
          if ((field.kind === 'link' && !field.holds) || value === undefined) continue
          if (!Array.isArray(value) || value.length > 0) kept[field.id] = value
        }
        puts.set(`tables/${table.id}/records/${id}`, {
          id,
          order: orders.get(id) ?? last(rows),
          number: ++number,
          at: context.now,
          ...makerOf(base, context),
          values: kept,
          ...(row.ai === undefined ? {} : { ai: row.ai }),
        })
      }
      for (const [id, order] of orders)
        if (table.records[id] !== undefined) puts.set(`tables/${table.id}/records/${id}/order`, order)
      return undefined
    },
  ),
  edit(
    {
      name: 'duplicateTable',
      says: 'Copy a table with its fields, views and templates, and with its records unless you leave them out. Copied records link to the same records of other tables as the first ones do, and links inside the table lead to the copies. Forms, workflows and comments are not copied',
      example: { table: 'People', name: 'People 2027', records: false },
    },
    { table: tableKey, id: ownId, name: Schema.optional(name), records: Schema.Boolean.pipe(withDefault(true)) },
    (puts, input, context) => {
      const { base } = puts,
        table = tableIn(base, input.table),
        tables = inOrder(base.tables)
      if (isRefusal(table)) return table
      if (tables.length >= mostTables) return refuse('too_large', `A base holds at most ${mostTables} tables`)
      const id = idFor(input.id, tableId, 't_', base.tables, context),
        name = copyName(tables, table.name, input.name)
      if (isRefusal(id)) return id
      if (isRefusal(name)) return name
      const next = tables[tables.indexOf(table) + 1],
        orders = placeBefore([...tables, { id, order: 0 }], [id], next?.id ?? null)
      if (isRefusal(orders)) return orders
      for (const [other, order] of orders) if (other !== id) puts.set(`tables/${other}/order`, order)

      // Fields keep their IDs, which count only inside their table. So formulas, filters and sorts stay right.
      const fields: Record<string, Field> = {},
        added = new Map<string, { readonly name: string; readonly order: number; readonly id: string }[]>()
      for (const field of fieldsOf(table)) {
        const free = withoutMark(field)
        // What it finds in its own table it finds in the copy from then on.
        if (free.kind === 'match' && free.table === table.id) fields[field.id] = { ...free, table: id }
        else if (field.kind !== 'link') fields[field.id] = free
        else if (field.table === table.id) fields[field.id] = { ...field, table: id }
        else {
          const target = base.tables[field.table],
            old = target?.fields[field.mirror]
          if (target === undefined || old === undefined) continue
          const others = added.get(target.id) ?? [...fieldsOf(target)]
          if (others.length >= mostFields) return refuse('too_large', `${target.name} has no room for another field`)
          const mirror = idFor(undefined, fieldId, 'f_', target.fields, context)
          if (isRefusal(mirror)) return mirror
          const other = {
            ...old,
            id: mirror,
            name: freeName(others, name),
            order: last(others),
            table: id,
            mirror: field.id,
            holds: false,
          }
          added.set(target.id, [...others, other])
          puts.set(`tables/${target.id}/fields/${mirror}`, other)
          copyRule(puts, [target.id, old.id], [target.id, mirror])
          // The copy holds its links itself, so nothing changes in the records of the other table.
          fields[field.id] = { ...field, mirror, holds: true }
        }
      }
      const copies = new Map(input.records ? recordsOf(table).map((row) => [row.id, context.id('r_')]) : [])
      const records = Object.fromEntries(
        [...copies].map(([from, to]) => {
          const row = table.records[from],
            values: Record<string, Value> = {}
          for (const field of Object.values(table.fields)) {
            const copied = fields[field.id]
            if (row === undefined || copied === undefined || (copied.kind === 'link' && !copied.holds)) continue
            const value =
              field.kind !== 'link'
                ? row.values[field.id]
                : linked(base, field, row).map((one) => (field.table === table.id ? (copies.get(one) ?? one) : one))
            if (value !== undefined && (!Array.isArray(value) || value.length > 0)) values[field.id] = value
          }
          const { maker: _maker, ...rest } = row ?? {}
          return [to, { ...rest, id: to, at: context.now, ...makerOf(base, context), values }]
        }),
      )
      const { baselines: _baselines, ...rest } = withoutSource(table)
      puts.set(`tables/${id}`, {
        ...rest,
        id,
        name,
        order: orders.get(id) ?? last(tables),
        fields,
        records,
        ...copiedBaselines(table, copies),
      })
      return undefined
    },
  ),
  edit(
    {
      name: 'duplicateField',
      says: 'Copy a field right after itself, with its values unless you leave them out. The copy of a link is a new link with an end of its own in the other table',
      example: { table: 'People', field: 'Stage', name: 'Stage last year' },
    },
    {
      table: tableKey,
      field: fieldKey,
      id: ownId,
      name: Schema.optional(name),
      values: Schema.Boolean.pipe(withDefault(true)),
    },
    (puts, input, context) => {
      const { base } = puts,
        table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      const field = find('field', table.fields, input.field),
        fields = fieldsOf(table)
      if (isRefusal(field)) return field
      if (fields.length >= mostFields) return refuse('too_large', `A table holds at most ${mostFields} fields`)
      const id = idFor(input.id, fieldId, 'f_', table.fields, context),
        name = copyName(fields, field.name, input.name)
      if (isRefusal(id)) return id
      if (isRefusal(name)) return name
      const orders = placeBefore(
        [...fields, { id, order: 0 }],
        [id],
        fields[fields.findIndex((one) => one.id === field.id) + 1]?.id ?? null,
      )
      if (isRefusal(orders)) return orders
      for (const [other, order] of orders) if (other !== id) puts.set(`tables/${table.id}/fields/${other}/order`, order)
      const copy = { ...withoutMark(field), id, name, order: orders.get(id) ?? last(fields) },
        at = `tables/${table.id}/fields/${id}`
      if (field.kind === 'link') {
        const target = base.tables[field.table],
          old = target?.fields[field.mirror]
        if (target === undefined || old === undefined) return refuse('not_there', 'The linked table is not there')
        const others = target.id === table.id ? [...fields, copy] : fieldsOf(target),
          mirror = idFor(undefined, fieldId, 'f_', { ...target.fields, [id]: true }, context)
        if (isRefusal(mirror)) return mirror
        if (others.length >= mostFields) return refuse('too_large', `${target.name} has no room for another field`)
        puts.set(at, { ...copy, mirror, holds: true })
        puts.set(`tables/${target.id}/fields/${mirror}`, {
          ...old,
          id: mirror,
          name: freeName(others, `${old.name.slice(0, 180)} copy`),
          order: Math.max(last(others), ...orders.values()) + 1,
          mirror: id,
          holds: false,
        })
        copyRule(puts, [target.id, old.id], [target.id, mirror])
      } else puts.set(at, copy)
      copyRule(puts, [table.id, field.id], [table.id, id])
      if (!input.values) return undefined
      for (const row of recordsOf(table)) {
        const value = field.kind === 'link' ? linked(base, field, row) : row.values[field.id]
        if (value === undefined || (Array.isArray(value) && value.length === 0)) continue
        puts.set(`tables/${table.id}/records/${row.id}/values/${id}`, value)
        if (isByAi(row, field.id)) noteAi(puts, table.id, row.id, id, value)
      }
      return undefined
    },
  ),
]
