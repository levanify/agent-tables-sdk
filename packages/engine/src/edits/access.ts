import { Schema } from 'effect'
import { type Access, type Field, nameField, type Table } from '../model.ts'
import { atLeast, isRefusal, type Refusal, type Role, refuse, roles } from '../refusal.ts'
import { list, text } from '../schema.ts'
import { type Json, type Put, valueAt } from '../tree.ts'
import { find } from '../values.ts'
import { edit, type Puts, tableIn, tableKey } from './edit.ts'

type Rule = NonNullable<Access['fields']>[string]
/** The rules without the empty parts, and nothing if there are none. */
function tidy({ see, records, fields = {} }: Access): Access | undefined {
  const left = Object.entries(fields).filter(([, rule]) => rule.see !== undefined || rule.change !== undefined)
  if (see === undefined && records === undefined && left.length === 0) return undefined
  return {
    ...(see === undefined ? {} : { see }),
    ...(records === undefined ? {} : { records }),
    ...(left.length === 0 ? {} : { fields: Object.fromEntries(left) }),
  }
}
const accessOf = (puts: Puts, table: string): Access => (puts.now(`tables/${table}/access`) ?? {}) as Access
const setRules = (puts: Puts, table: string, access: Access): void =>
  puts.set(`tables/${table}/access`, tidy(access) ?? null)
const ruleOf = (puts: Puts, table: string, field: string): Rule | undefined => accessOf(puts, table).fields?.[field]

/**
 * What goes along when these fields are deleted: their rules, and the values of those that not everybody saw.
 * Other values stay in the records out of sight, but nobody would know any more that these are not for everyone.
 */
export function forgetFields(puts: Puts, fields: readonly (readonly [table: string, field: string])[]): void {
  const wasHidden = fields.some(([table, field]) => ruleOf(puts, table, field)?.see !== undefined)
  for (const [tableId, field] of fields) {
    const { records, fields: rules = {}, ...rest } = accessOf(puts, tableId),
      { [field]: _gone, ...left } = rules
    setRules(puts, tableId, {
      ...rest,
      fields: left,
      ...(records === undefined ? {} : { records: { ...records, by: records.by.filter((one) => one !== field) } }),
    })
    if (!wasHidden) continue
    for (const row of Object.values(puts.base.tables[tableId]?.records ?? {})) {
      const at = `tables/${tableId}/records/${row.id}`
      if (row.values[field] !== undefined) puts.set(`${at}/values/${field}`, null)
      if (row.stamps?.[field] !== undefined) puts.set(`${at}/stamps/${field}`, null)
    }
  }
}
/** The other way round, for a field that comes back from the trash: `deleted` is the change that took it away. */
export function recallField(puts: Puts, deleted: readonly Put[], table: string, field: string): void {
  const was = deleted.find(({ at }) => at === `tables/${table}/access`)?.before as Access | null | undefined,
    rule = was?.fields?.[field],
    now = accessOf(puts, table),
    named = was?.records?.by.includes(field) === true
  setRules(puts, table, {
    ...now,
    ...(rule === undefined ? {} : { fields: { ...now.fields, [field]: rule } }),
    ...(named && now.records !== undefined && !now.records.by.includes(field)
      ? { records: { ...now.records, by: [...now.records.by, field] } }
      : {}),
  })
  for (const { at, before, after } of deleted) {
    const [top, of, part, record, what, value] = at.split('/')
    if (top !== 'tables' || of !== table || part !== 'records' || value !== field || after !== null) continue
    const row = valueAt(puts.base as unknown as Json, `tables/${table}/records/${record}`)
    if (row !== null && valueAt(row, `${what}`) !== null) puts.set(at, before as string)
  }
}
/** A copy of a field is for the same people. */
export function copyRule(puts: Puts, from: readonly [string, string], to: readonly [string, string]): void {
  const rule = ruleOf(puts, ...from),
    now = accessOf(puts, to[0])
  if (rule !== undefined) setRules(puts, to[0], { ...now, fields: { ...now.fields, [to[1]]: rule } })
}

const lowest = Schema.optional(Schema.NullOr(Schema.Literals(roles)))
/** A role that lets everybody in says nothing. */
const above = (role: Role | null | undefined, least: Role): Role | undefined =>
  role === null || role === undefined || atLeast(least, role) ? undefined : role
/** Undefined leaves the rule as it is, and null takes it away. */
const next = (given: Role | null | undefined, old: Role | undefined, least: Role) =>
  given === undefined ? old : above(given, least)
function recordsIn(
  table: Table,
  given: { readonly below: Role; readonly by: readonly string[] } | null | undefined,
  old: Access['records'],
): Access['records'] | Refusal {
  if (given === undefined) return old
  if (given === null || given.below === 'viewer') return undefined
  const by: string[] = []
  for (const key of given.by) {
    const field: Field | Refusal | undefined = key === 'maker' ? undefined : find('field', table.fields, key)
    if (isRefusal(field)) return field
    if (field !== undefined && field.kind !== 'person')
      return refuse('invalid', `${field.name} does not hold people, so it cannot say whose record it is`)
    by.push(field?.id ?? 'maker')
  }
  return { below: given.below, by: [...new Set(by)] }
}

export const accessEdits = [
  edit(
    {
      name: 'setAccess',
      says: 'Say who sees a table, its records and its fields, and who changes a field. Only owners can, and owners always see and change everything. What is not named stays as it is',
      role: 'owner',
      example: {
        table: 'People',
        see: 'commenter',
        records: { below: 'editor', by: ['maker'] },
        fields: { Deal: { see: 'editor', change: 'owner' } },
      },
    },
    {
      table: tableKey,
      see: lowest.annotate({ description: 'The lowest role that sees the table. Null is everybody who has the base' }),
      records: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            below: Schema.Literals(roles).annotate({ description: 'People below this role see only some records' }),
            by: list(text(300, 1), 21, 1).annotate({
              description: 'Which ones: person fields that name them, and "maker" for records they made',
            }),
          }),
        ),
      ).annotate({ description: 'Null lets everybody who sees the table see all its records' }),
      fields: Schema.optional(
        Schema.Record(
          Schema.String,
          Schema.NullOr(
            Schema.Struct({
              see: lowest.annotate({
                description: 'The lowest role that sees the field and what is worked out from it. Null is everybody',
              }),
              change: lowest.annotate({ description: 'The lowest role that changes it. Null is every editor' }),
            }),
          ),
        ),
      ).annotate({
        description: 'Field names or IDs, each with its rules. Null takes them away, and other fields keep theirs',
      }),
    },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const old = table.access ?? {},
        records = recordsIn(table, input.records, old.records)
      if (isRefusal(records)) return records
      const fields: Record<string, Rule> = { ...old.fields }
      for (const [key, rule] of Object.entries(input.fields ?? {})) {
        const field = find('field', table.fields, key)
        if (isRefusal(field)) return field
        const was = fields[field.id],
          see = rule === null ? undefined : next(rule.see, was?.see, 'viewer'),
          change = rule === null ? undefined : next(rule.change, was?.change, 'editor')
        if (see !== undefined && field.id === nameField(table)?.id)
          return refuse('invalid', `${field.name} names the records, so everybody who sees ${table.name} sees it`)
        fields[field.id] = { ...(see === undefined ? {} : { see }), ...(change === undefined ? {} : { change }) }
      }
      setRules(puts, table.id, { see: next(input.see, old.see, 'viewer'), records, fields })
      return undefined
    },
  ),
]
