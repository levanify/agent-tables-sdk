import { Schema } from 'effect'
import { parseFormula, renameFields } from '../formula.ts'
import { canPair } from '../matching.ts'
import {
  type Base,
  barcodes,
  color,
  colors,
  dateLooks,
  type Field,
  type FieldOf,
  fieldId,
  fieldsOf,
  inOrder,
  isWorkedOut,
  kinds,
  mostPairs,
  name,
  numberFormat,
  type Option,
  optionId,
  ratingIcons,
  rollupHow,
  type Table,
  tableId,
} from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { isZone } from '../schedule.ts'
import { list, text, trimmedText, whole } from '../schema.ts'
import type { Put } from '../tree.ts'
import { find } from '../values.ts'
import { forgetFields } from './access.ts'
import { aiInput, withAi } from './ai.ts'
import { convert } from './convert.ts'
import {
  before,
  type Context,
  chain,
  each,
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
import { addressProblem, countingIn, given, withOptions } from './field-options.ts'
import { filterInput } from './rules.ts'

export const mostFields = 200
export const mostTables = 100
const optionInput = Schema.Union([
  name,
  Schema.Struct({ id: Schema.optional(optionId), was: Schema.optional(name), name, color: Schema.optional(color) }),
])
const parts = {
  options: Schema.optional(list(optionInput, 500)).annotate({
    description:
      'choice and choices: all that can be chosen, as names. {"was": "Lead", "name": "Contact"} renames one. One that is left out goes from every record',
  }),
  table: Schema.optional(tableKey).annotate({
    description: 'link: the table it links to. match: the table to look in',
  }),
  link: Schema.optional(fieldKey).annotate({
    description: 'rollup and lookup: the link field of this table to follow',
  }),
  field: Schema.optional(fieldKey).annotate({
    description: 'rollup, lookup and match: the field of the other records to take',
  }),
  pairs: Schema.optional(list(Schema.Struct({ here: fieldKey, there: fieldKey }), mostPairs, 1)).annotate({
    description:
      'match: finds the records of the other table where each field "there" has the same value as the field "here" of this table. A blank matches nothing, and case does not count',
  }),
  how: Schema.optional(Schema.NullOr(rollupHow)).annotate({
    description:
      'rollup: how to take them together. match: the same, and null or left out shows each value by itself, up to 200. median and range are for numbers and dates, unique and filled count, all and any answer yes or no, list leaves out repeats and joined keeps them',
  }),
  filter: Schema.optional(Schema.NullOr(filterInput)).annotate({
    description:
      'rollup, lookup and match: only the records that pass count. link: the picker offers only these, as a guide and not a check. It is about fields of the other table',
  }),
  single: Schema.optional(Schema.Boolean).annotate({
    description: 'link: takes one record. Records that link to several already keep them until a link is added',
  }),
  formula: Schema.optional(text(2_000)).annotate({
    description: 'formula: such as IF({Paid}, "done", {Total} - {Deposit}). list_functions shows what it can use',
  }),
  format: Schema.optional(numberFormat),
  decimals: Schema.optional(whole(0, 8)).annotate({
    description: 'number: how many to show. Without it none, or 2 for money. The whole value is kept',
  }),
  symbol: Schema.optional(text(5)).annotate({ description: 'number as money: such as $' }),
  time: Schema.optional(Schema.Boolean).annotate({ description: 'date: whether it has a time' }),
  description: Schema.optional(text(2_000)).annotate({ description: 'What the field is for. It shows on the heading' }),
  default: Schema.optional(Schema.Json).annotate({
    description: 'What new records start with. A date can be "today" or "today+7", and people "me". Null for nothing',
  }),
  unique: Schema.optional(Schema.Boolean).annotate({
    description: 'text, email, url, phone and number: no two records may have the same',
  }),
  ai: aiInput,
  rich: Schema.optional(Schema.Boolean).annotate({
    description: 'long: the text is Markdown and shows as formatted text',
  }),
  most: Schema.optional(whole(1, 10)).annotate({ description: 'rating: the highest, 5 if left out' }),
  icon: Schema.optional(Schema.Literals(ratingIcons)).annotate({ description: 'rating: star if left out' }),
  grouped: Schema.optional(Schema.Boolean).annotate({ description: 'number: 1,200 and not 1200. True if left out' }),
  bar: Schema.optional(Schema.Boolean).annotate({ description: 'number as percent: shows a bar' }),
  lowest: Schema.optional(Schema.NullOr(Schema.Finite)).annotate({
    description: 'number: the lowest that can be written',
  }),
  highest: Schema.optional(Schema.NullOr(Schema.Finite)).annotate({
    description: 'number: the highest that can be written',
  }),
  look: Schema.optional(Schema.Literals(dateLooks)).annotate({
    description: 'date: how people see it. You always read and write 2026-01-31',
  }),
  half: Schema.optional(Schema.Boolean).annotate({ description: 'date with a time: 1:30 pm and not 13:30' }),
  many: Schema.optional(Schema.Boolean).annotate({ description: 'person: takes several people' }),
  seconds: Schema.optional(Schema.Boolean).annotate({ description: 'duration: h:mm:ss and not h:mm' }),
  code: Schema.optional(Schema.Literals(barcodes)).annotate({ description: 'barcode: its kind' }),
  prefix: Schema.optional(text(20)).annotate({ description: 'counter: text before the number, such as INV-' }),
  digits: Schema.optional(whole(1, 12)).annotate({
    description: 'counter: at least this many digits, such as 4 for 0042',
  }),
  fields: Schema.optional(list(fieldKey, 200)).annotate({
    description: 'changedAt and changedBy: only changes of these fields count. An empty list means any',
  }),
  label: Schema.optional(trimmedText(100, 1)).annotate({ description: 'button: what it says' }),
  address: Schema.optional(text(2_000)).annotate({
    description: 'button: a formula for the http or https address it opens, such as "https://example.com/" & {Code}',
  }),
}
const kind = Schema.Literals(kinds)
export const fieldInput = Schema.Struct({ id: ownId, name, kind, ...parts })
type FieldInput = Partial<typeof fieldInput.Type> & Pick<typeof fieldInput.Type, 'name' | 'kind'>

function optionsFrom(
  given: readonly (typeof optionInput.Type)[],
  old: readonly Option[],
  context: Context,
): readonly Option[] | Refusal {
  const made: Option[] = []
  for (const input of given) {
    const one = typeof input === 'string' ? { name: input } : input
    const before = 'was' in one ? one.was : undefined,
      was = old.find((option) =>
        'id' in one && one.id !== undefined
          ? option.id === one.id
          : option.name.toLowerCase() === (before ?? one.name).toLowerCase(),
      )
    if (before !== undefined && was === undefined) return refuse('invalid', `There is no option called "${before}"`)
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
function fieldFrom(...[base, table, input, about, old, context]: Parameters<typeof kindFrom>): Field | Refusal {
  const made = kindFrom(base, table, input, about, old, context)
  const next = isRefusal(made) ? made : withOptions(base, made, input, old)
  return isRefusal(next) ? next : withAi(table, next, input.ai, old)
}
function kindFrom(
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
        ...given({ grouped: input.grouped, bar: input.bar, lowest: input.lowest, highest: input.highest }),
      }
    case 'date':
      return { ...shared, kind: 'date', time: input.time ?? false, ...given({ look: input.look, half: input.half }) }
    case 'long':
      return { ...shared, kind: 'long', ...given({ rich: input.rich }) }
    case 'rating':
      return { ...shared, kind: 'rating', ...given({ most: input.most, icon: input.icon }) }
    case 'counter':
      return { ...shared, kind: 'counter', ...given({ prefix: input.prefix || undefined, digits: input.digits }) }
    case 'person':
      return { ...shared, kind: 'person', many: input.many ?? false }
    case 'duration':
      return { ...shared, kind: 'duration', seconds: input.seconds ?? false }
    case 'barcode':
      return { ...shared, kind: 'barcode', code: input.code ?? 'qr' }
    case 'changedAt':
    case 'changedBy': {
      const ids: string[] = []
      for (const name of input.fields ?? []) {
        // What was watched before may be deleted by now.
        const wasWatched = old?.kind === input.kind && old.fields?.includes(name)
        if (wasWatched && table.fields[name] === undefined) continue
        const found = find('field', table.fields, name)
        if (isRefusal(found)) return found
        if (isWorkedOut(found)) return refuse('invalid', `${found.name} is worked out by itself, so nobody changes it`)
        if (!ids.includes(found.id)) ids.push(found.id)
      }
      return { ...shared, kind: input.kind, ...(ids.length === 0 ? {} : { fields: ids }) }
    }
    case 'button': {
      if (input.address === undefined) return refuse('invalid', 'Give the address that the button opens')
      const read = kindFrom(base, table, { ...input, kind: 'formula', formula: input.address }, about, old, context)
      if (isRefusal(read) || read.kind !== 'formula') return read
      const no = addressProblem(read.formula)
      return no ?? { ...shared, kind: 'button', label: input.label ?? input.name.slice(0, 100), address: read.formula }
    }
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
    case 'lookup':
    case 'rollup': {
      const link = find('field', table.fields, input.link ?? '')
      if (isRefusal(link)) return link
      if (link.kind !== 'link') return refuse('invalid', `${link.name} is not a link to another table`)
      const target = base.tables[link.table]
      if (target === undefined) return refuse('not_there', 'The linked table is not there')
      const how = input.kind === 'lookup' ? 'lookup' : (input.how ?? 'list'),
        from =
          input.field === undefined && how === 'count'
            ? fieldsOf(target)[0]
            : find('field', target.fields, input.field ?? '')
      if (from === undefined) return refuse('invalid', 'Choose a field of the linked table')
      if (isRefusal(from)) return from
      const counting = countingIn(base, target, input.filter, old)
      if (isRefusal(counting)) return counting
      const taken = { ...shared, link: link.id, field: from.id, ...counting }
      return how === 'lookup' ? { ...taken, kind: 'lookup' } : { ...taken, kind: 'rollup', how }
    }
    case 'match': {
      const target = input.table === undefined ? undefined : tableIn(base, input.table)
      if (target === undefined) return refuse('invalid', 'Give the table to look in')
      if (isRefusal(target)) return target
      const pairs = each(input.pairs ?? [], (pair) => {
        const here = find('field', table.fields, pair.here),
          there = find('field', target.fields, pair.there)
        if (isRefusal(here)) return here
        if (isRefusal(there)) return there
        const wrong = [here, there].find((one) => !canPair(one))
        if (wrong !== undefined) return refuse('invalid', `Records cannot be matched by ${wrong.name}`)
        return here.id === about.id
          ? refuse('invalid', `${here.name} cannot be matched by itself`)
          : { here: here.id, there: there.id }
      })
      if (isRefusal(pairs)) return pairs
      if (pairs.length === 0) return refuse('invalid', 'Give the pairs of fields that have to be the same')
      const how = input.how ?? undefined,
        from =
          input.field === undefined && how === 'count'
            ? fieldsOf(target)[0]
            : find('field', target.fields, input.field ?? '')
      if (from === undefined) return refuse('invalid', 'Choose a field of the other table')
      if (isRefusal(from)) return from
      const counting = countingIn(base, target, input.filter, old)
      if (isRefusal(counting)) return counting
      return { ...shared, kind: 'match', table: target.id, pairs, field: from.id, ...given({ how }), ...counting }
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
  const link = linkFrom(
    base,
    { id, name: input.name, order, kind: 'link', table: target.id, mirror, holds: true },
    input,
  )
  if (isRefusal(link)) return link
  puts.set(at(table.id, id), link)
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
/** A link with what can be set about it. */
function linkFrom(
  base: Base,
  link: FieldOf<'link'>,
  input: Pick<FieldInput, 'filter' | 'single' | 'description' | 'default' | 'unique' | 'ai'>,
): Field | Refusal {
  const { filter, single: _single, description: _description, ...plain } = link,
    target = base.tables[link.table]
  if (target === undefined) return refuse('not_there', 'The linked table is not there')
  const wanted = input.filter === undefined ? filter : input.filter,
    offers = countingIn(base, target, wanted, link)
  if (isRefusal(offers)) return offers
  const next = withOptions(
    base,
    { ...plain, ...given({ single: input.single ?? link.single }), ...offers },
    { ...input, description: input.description ?? link.description },
    undefined,
  )
  return isRefusal(next) ? next : withAi(target, next, input.ai, undefined)
}
export const tableEdits = [
  edit(
    {
      name: 'setTimeZone',
      says: 'Set where the base has its day, for "today", TODAY() and when records were made. Null goes by UTC',
      example: { zone: 'Asia/Singapore' },
    },
    { zone: Schema.NullOr(text(60)) },
    (puts, { zone }) => {
      if (zone !== null && !isZone(zone))
        return refuse('invalid', `"${zone}" is not a time zone. Use a name such as Asia/Singapore`)
      puts.set('zone', zone)
      return undefined
    },
  ),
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
    { id: ownId, name, fields: Schema.optional(list(fieldInput, 100, 1)) },
    (puts, { id: given, name, fields }, context) => {
      const { base } = puts
      if (Object.values(base.tables).some((table) => table.name.toLowerCase() === name.toLowerCase()))
        return refuse('invalid', `There is a table called "${name}" already`)
      if (Object.keys(base.tables).length >= mostTables)
        return refuse('too_large', `A base holds at most ${mostTables} tables`)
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
    { table: tableKey, name: Schema.optional(name), before },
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
          if (other.id !== table.id && field.kind === 'link' && field.table === table.id) {
            puts.set(at(other.id, field.id), null)
            forgetFields(puts, [[other.id, field.id]])
          }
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
      says: 'Rename, move or set up a field. To rename a choice, write {"was": "Lead", "name": "Contact"} among the options: one that is left out goes from every record. A new kind reads every value again, and blanks what does not fit. New limits leave the values that are there alone',
      example: { table: 'People', field: 'Stage', options: ['Lead', 'Customer', 'Former customer'] },
    },
    {
      ...parts,
      table: tableKey,
      field: fieldKey,
      from: parts.field,
      fromTable: parts.table.annotate({
        description: 'match: another table to look in. Give pairs and from along with it',
      }),
      name: Schema.optional(name),
      kind: Schema.optional(kind),
      before,
    },
    (puts, { table: tableName, field: fieldName, from, fromTable, before: target, ...input }, context) => {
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
      const { table: wasTable, ...kept } = old as Field & { readonly table?: string },
        source = fromTable ?? (old.kind === 'match' ? wasTable : undefined)
      const shown = { ...old, ...about, name: input.name ?? old.name },
        // A new name or place must not need everything that the field is made of to be there still.
        isSame = Object.keys(input).every((part) => part === 'name') && from === undefined && fromTable === undefined
      const next = isSame
        ? shown
        : old.kind === 'link'
          ? linkFrom(base, shown as FieldOf<'link'>, input)
          : fieldFrom(
              base,
              table,
              {
                ...(kept as FieldInput),
                ...(from === undefined ? {} : { field: from }),
                ...(source === undefined ? {} : { table: source }),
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
      const isNarrower =
        (next.kind === 'date' && old.kind === 'date' && next.time !== old.time) ||
        (next.kind === 'person' && old.kind === 'person' && old.many && !next.many) ||
        (next.kind === 'rating' && old.kind === 'rating' && (next.most ?? 5) < (old.most ?? 5))
      if (isNew || isNarrower) convert(puts, table, old, next, context)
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
      forgetFields(puts, [
        [table.id, field.id],
        ...(field.kind === 'link' ? [[field.table, field.mirror] as const] : []),
      ])
      return undefined
    },
  ),
]

/** The formula with field names instead of IDs. */
export const formulaShown = (table: Table, { formula }: Pick<FieldOf<'formula'>, 'formula'>): string =>
  renameFields(formula, (id) => table.fields[id]?.name ?? 'deleted field')
