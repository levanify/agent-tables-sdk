/** Filters and sorts, as edits take them. */
import { Schema } from 'effect'
import { isList } from '../cells.ts'
import { readWhen } from '../days.ts'
import { rulesIn } from '../filters.ts'
import {
  type Base,
  type Field,
  type Filter,
  isWorkedOut,
  type Rule,
  type Table,
  tests,
  type Value,
  value,
} from '../model.ts'
import { placeIn, pointOf } from '../places.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { list, withDefault } from '../schema.ts'
import { dateIn, find, ruleField, valueIn } from '../values.ts'
import { each, fieldKey } from './edit.ts'

export const ruleInput = Schema.Struct({
  field: fieldKey,
  test: Schema.Literals(tests).annotate({
    description:
      'anyOf, noneOf and allOf take a list. between takes value and to, and both ends count. A date can be in a period: is "this week", between "last month" and "today". hasPoint, noPoint and near are for locations. near takes a point as value, such as "1.3521, 103.8198", and kilometres as to',
  }),
  value: Schema.optional(value).annotate({
    description:
      'Dates can be 2026-01-31, "today", "tomorrow", "yesterday", "today+7", "today-30", "this week", "last month", "next year", "past 7 days" or "next 7 days". Weeks start on Monday, days are those of the time zone of the base, and past and next days count today',
  }),
  to: Schema.optional(value).annotate({ description: 'between: the other end. near: how many kilometres' }),
})
type RuleInput = typeof ruleInput.Type
interface FilterInput {
  readonly match: 'all' | 'any'
  readonly rules: readonly RuleInput[]
  readonly groups?: readonly FilterInput[] | undefined
}
const filterParts = {
  match: Schema.Literals(['all', 'any']).pipe(withDefault('all')),
  rules: list(ruleInput, 50).pipe(withDefault([])),
}
const withGroups = (group: Schema.Codec<FilterInput, unknown>): Schema.Codec<FilterInput, unknown> =>
  Schema.Struct({
    ...filterParts,
    groups: Schema.optional(list(group, 20)).annotate({
      description: 'Groups of rules, each with its own all or any. A group can have groups, up to three levels in all',
    }),
  })
export const filterInput = withGroups(withGroups(Schema.Struct(filterParts)))
const mostRules = 100
export const sortInput = Schema.Struct({ field: fieldKey, down: Schema.Boolean.pipe(withDefault(false)) })

/** What rules said before. Options and records that are gone by now may stay in them. Rules about a gone field leave. */
export type Held = ReadonlySet<unknown>
export const heldBy = (...filters: readonly (Filter | undefined)[]): Held =>
  new Set(filters.flatMap(rulesIn).flatMap(({ field, value, to }) => [field, value, to].flat()))
const isListTest = (test: Rule['test']) => test === 'anyOf' || test === 'noneOf' || test === 'allOf'
/** One end of a rule as it is kept. Null is blank. */
function endIn(base: Base, field: Field, test: Rule['test'], given: Value, held: Held): Value | null | Refusal {
  if (isWorkedOut(field)) return given
  if (field.kind === 'checkbox' && given === false) return false
  // A day stays a day where the field has a time, so that it covers all its hours.
  if (field.kind === 'date' && typeof given === 'string') {
    const text = given.trim()
    if (readWhen(text) !== undefined || dateIn(text, false) === text) return text
  }
  const read = (one: Value) => {
    const found = valueIn(base, field, one as string)
    return isRefusal(found) && held.has(one) ? one : found
  }
  if (field.kind !== 'choice' && !isList(field)) return read(given)
  const ids = each(Array.isArray(given) ? (given as readonly string[]) : [given], read)
  if (isRefusal(ids)) return ids
  const list = [...new Set(ids.flatMap((one) => (one === null ? [] : one)) as string[])]
  if (list.length === 0) return null
  return field.kind === 'choice' && !isListTest(test) && !Array.isArray(given) ? (list[0] ?? null) : list
}
function ruleIn(base: Base, table: Table, { field: key, test, value, to }: RuleInput, held: Held): Rule | Refusal {
  const found = find('field', table.fields, key)
  if (isRefusal(found)) return found
  const field = ruleField(base, table, found)
  const about = { field: field.id, test }
  if (test === 'empty' || test === 'filled') return about
  if (test === 'hasPoint' || test === 'noPoint' || test === 'near') {
    // A field can have become another kind since the rule was made.
    if (field.kind !== 'location' && !held.has(field.id)) return refuse('invalid', `${field.name} is not a location`)
    return test === 'near' ? nearIn(about, value, to) : about
  }
  if (value === undefined) return about
  if (test === 'contains' || test === 'containsNot' || test === 'startsWith' || test === 'endsWith')
    return { ...about, value: String(value) }
  const from = endIn(base, field, test, value, held),
    till = test !== 'between' || to === undefined ? null : endIn(base, field, test, to, held)
  if (isRefusal(from)) return from
  if (isRefusal(till)) return till
  return { ...about, ...(from === null ? {} : { value: from }), ...(till === null ? {} : { to: till }) }
}
function nearIn(about: Pick<Rule, 'field' | 'test'>, value: Value | undefined, to: Value | undefined): Rule | Refusal {
  const middle = value === undefined || value === '' ? undefined : (placeIn(value as string) ?? ''),
    far = to === undefined || to === '' ? undefined : Number(to)
  if (middle !== undefined && pointOf(middle) === undefined)
    return refuse(
      'invalid',
      `near needs a point such as "1.3521, 103.8198", not ${JSON.stringify(value).slice(0, 100)}`,
    )
  if (far !== undefined && !(far > 0)) return refuse('invalid', 'near needs a number of kilometres above 0 as "to"')
  return { ...about, ...(middle === undefined ? {} : { value: middle }), ...(far === undefined ? {} : { to: far }) }
}
export function filterIn(
  base: Base,
  table: Table,
  input: FilterInput | Filter,
  held: Held = new Set(),
): Filter | Refusal {
  if (rulesIn(input).length > mostRules) return refuse('too_large', `A filter has at most ${mostRules} rules`)
  const isLeft = ({ field }: RuleInput) => table.fields[field] === undefined && held.has(field)
  const rules = each(
      input.rules.filter((one) => !isLeft(one)),
      (one) => ruleIn(base, table, one, held),
    ),
    groups = each(input.groups ?? [], (one) => filterIn(base, table, one, held))
  if (isRefusal(rules)) return rules
  if (isRefusal(groups)) return groups
  const filled = groups.filter((group) => rulesIn(group).length > 0)
  return { match: input.match, rules, ...(filled.length === 0 ? {} : { groups: filled }) }
}
export const idOf = (table: Table) => (key: string) => {
  const field = find('field', table.fields, key)
  return isRefusal(field) ? field : field.id
}
export const sortsIn = (table: Table, sorts: readonly (typeof sortInput.Type)[]) =>
  each(sorts, ({ field, down }) => {
    const id = idOf(table)(field)
    return isRefusal(id) ? id : { field: id, down }
  })
