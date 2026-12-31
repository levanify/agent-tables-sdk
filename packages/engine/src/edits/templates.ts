import { Schema } from 'effect'
import {
  type Base,
  type Field,
  fieldsOf,
  inOrder,
  isWorkedOut,
  name,
  recordId,
  type Table,
  type Template,
  templateId,
  type Value,
} from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { list, withDefault } from '../schema.ts'
import type { Json } from '../tree.ts'
import { find, valueIn } from '../values.ts'
import { before, chain, edit, fieldKey, idFor, key, last, ownId, tableIn, tableKey, values } from './edit.ts'
import { read, recordStep } from './records.ts'

const templateKey = key.annotate({ description: 'The ID or name of a template' })
const linkedInput = list(
  Schema.Struct({ field: fieldKey.annotate({ description: 'A link of this table' }), values }),
  50,
).annotate({ description: 'Records to make in the linked tables, one for each item' })

function valuesIn(base: Base, table: Table, given: Readonly<Record<string, Json>>) {
  const all = read(base, table, given, undefined)
  return isRefusal(all)
    ? all
    : (Object.fromEntries(all.flatMap(([field, value]) => (value === null ? [] : [[field.id, value]]))) as Readonly<
        Record<string, Value>
      >)
}
function linkedIn(
  base: Base,
  table: Table,
  given: typeof linkedInput.Type,
): readonly Template['linked'][number][] | Refusal {
  const linked: Template['linked'][number][] = []
  for (const { field: name, values } of given) {
    const field = find('field', table.fields, name)
    if (isRefusal(field)) return field
    const target = field.kind === 'link' ? base.tables[field.table] : undefined
    if (target === undefined) return refuse('invalid', `${field.name} is not a link to another table`)
    const kept = valuesIn(base, target, values)
    if (isRefusal(kept)) return kept
    linked.push({ field: field.id, values: kept })
  }
  return linked
}
/** What is still possible: a field, option or record that is gone since then is left out. */
export function fitting(
  base: Base,
  table: Table,
  values: Readonly<Record<string, Value>>,
): readonly (readonly [Field, Value])[] {
  return fieldsOf(table).flatMap((field) => {
    const value = values[field.id]
    if (value === undefined || isWorkedOut(field)) return []
    const target = field.kind === 'link' ? base.tables[field.table] : undefined
    const known = !Array.isArray(value)
      ? value
      : field.kind === 'link'
        ? value.filter((id) => target?.records[id] !== undefined)
        : field.kind === 'choices'
          ? value.filter((id) => field.options.some((option) => option.id === id))
          : field.kind === 'person'
            ? value.filter((id) => base.people?.[id] !== undefined)
            : value
    const now = valueIn(base, field, known)
    return isRefusal(now) || now === null ? [] : [[field, now] as const]
  })
}
export const templatesOf = (table: Table): readonly Template[] => inOrder(table.templates ?? {})
const templateIn = (table: Table, name: string) => find('template', table.templates ?? {}, name)

export const templateEdits = [
  edit(
    {
      name: 'addTemplate',
      says: 'Keep a set of values that new records can start with, and the records to make and link along with each one',
      example: {
        table: 'People',
        name: 'New lead',
        values: { Stage: 'Lead' },
        linked: [{ field: 'Tasks', values: { Name: 'Call' } }],
      },
    },
    { table: tableKey, id: ownId, name, values, linked: linkedInput.pipe(withDefault([])) },
    (puts, input, context) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const all = templatesOf(table)
      if (all.length >= 100) return refuse('too_large', 'A table has at most 100 templates')
      if (all.some(({ name }) => name.toLowerCase() === input.name.toLowerCase()))
        return refuse('invalid', `There is a template called "${input.name}" already`)
      const id = idFor(input.id, templateId, 'e_', table.templates ?? {}, context),
        values = valuesIn(puts.base, table, input.values),
        linked = linkedIn(puts.base, table, input.linked)
      if (isRefusal(id)) return id
      if (isRefusal(values)) return values
      if (isRefusal(linked)) return linked
      const template: Template = { id, name: input.name, order: last(all), values, linked }
      if (table.templates === undefined) puts.set(`tables/${table.id}/templates`, { [id]: template })
      else puts.set(`tables/${table.id}/templates/${id}`, template)
      return undefined
    },
  ),
  edit(
    {
      name: 'changeTemplate',
      says: 'Rename a template, or replace its values or its linked records. What is not named stays as it is',
      example: { table: 'People', template: 'New lead', values: { Stage: 'Customer' } },
    },
    {
      table: tableKey,
      template: templateKey,
      name: Schema.optional(name),
      values: Schema.optional(values),
      linked: Schema.optional(linkedInput),
    },
    (puts, input) => {
      const { base } = puts,
        table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      const old = templateIn(table, input.template)
      if (isRefusal(old)) return old
      const wanted = input.name?.toLowerCase()
      if (templatesOf(table).some((one) => one.id !== old.id && one.name.toLowerCase() === wanted))
        return refuse('invalid', `There is a template called "${input.name}" already`)
      const next = input.values === undefined ? old.values : valuesIn(base, table, input.values),
        linked = input.linked === undefined ? old.linked : linkedIn(base, table, input.linked)
      if (isRefusal(next)) return next
      if (isRefusal(linked)) return linked
      puts.set(`tables/${table.id}/templates/${old.id}`, { ...old, name: input.name ?? old.name, values: next, linked })
      return undefined
    },
  ),
  edit(
    {
      name: 'deleteTemplate',
      says: 'Delete a template. The records made from it stay',
      example: { table: 'People', template: 'New lead' },
    },
    { table: tableKey, template: templateKey },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const old = templateIn(table, input.template)
      if (isRefusal(old)) return old
      puts.set(`tables/${table.id}/templates/${old.id}`, null)
      return undefined
    },
  ),
  edit(
    {
      name: 'addFromTemplate',
      says: 'Add a record from a template, with its linked records. Values given here win over those of the template',
      example: { table: 'People', template: 'New lead', values: { Name: 'Ada Lovelace' } },
    },
    { table: tableKey, template: templateKey, id: ownId, values: values.pipe(withDefault({})), before },
    ({ base }, input, context) => {
      const table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      const template = templateIn(table, input.template)
      if (isRefusal(template)) return template
      const start: Record<string, Json> = Object.fromEntries(
        fitting(base, table, template.values).map(([{ id }, value]) => [id, value]),
      )
      for (const [name, value] of Object.entries(input.values)) {
        const field = find('field', table.fields, name)
        if (isRefusal(field)) return field
        start[field.id] = value
      }
      const steps: ReturnType<typeof recordStep>[] = []
      for (const { field: link, values } of template.linked) {
        const field = table.fields[link],
          target = field?.kind === 'link' ? base.tables[field.table] : undefined
        if (target === undefined) continue
        const id = idFor(undefined, recordId, 'r_', target.records, context),
          has = start[link],
          records = [
            { id, values: Object.fromEntries(fitting(base, target, values).map(([one, now]) => [one.id, now])) },
          ]
        steps.push(recordStep('addRecords', { table: target.id, records }, context))
        start[link] = [...(Array.isArray(has) ? has : typeof has === 'string' && has !== '' ? [has] : []), id as string]
      }
      const record = { ...(input.id === undefined ? {} : { id: input.id }), values: start },
        about = { table: table.id, records: [record], ...(input.before === undefined ? {} : { before: input.before }) }
      return chain(base, [...steps, recordStep('addRecords', about, context)])
    },
  ),
]
