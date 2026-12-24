import {
  type Field,
  isWorkedOut,
  type Json,
  type Kind,
  type RawEdit,
  type Rule,
  type Table,
  type View,
} from '@agent-tables/engine'

export const kindNames: Readonly<Record<Kind, string>> = {
  text: 'Text',
  long: 'Long text',
  number: 'Number',
  choice: 'One choice',
  choices: 'Several choices',
  date: 'Date',
  checkbox: 'Checkbox',
  rating: 'Rating',
  email: 'Email',
  url: 'Web address',
  phone: 'Phone',
  link: 'Link to records',
  rollup: 'Rollup of a link',
  formula: 'Formula',
  counter: 'Number of the record',
  madeAt: 'Made at',
  madeBy: 'Made by',
}
export const testNames: Readonly<Record<Rule['test'], string>> = {
  is: 'is',
  isNot: 'is not',
  contains: 'contains',
  containsNot: 'does not contain',
  more: 'is more than',
  less: 'is less than',
  atLeast: 'is at least',
  atMost: 'is at most',
  anyOf: 'is any of',
  empty: 'is blank',
  filled: 'is not blank',
}
const dates: Partial<Readonly<Record<Rule['test'], string>>> = {
  more: 'is after',
  less: 'is before',
  atLeast: 'is on or after',
  atMost: 'is on or before',
}
export const isDay = (field: Field): boolean => field.kind === 'date' || field.kind === 'madeAt'
export const testName = (field: Field, test: Rule['test']): string =>
  (isDay(field) ? dates[test] : undefined) ?? testNames[test]
export function testsFor(field: Field): readonly Rule['test'][] {
  switch (field.kind) {
    case 'checkbox':
      return ['is']
    case 'choice':
      return ['is', 'isNot', 'empty', 'filled']
    case 'choices':
      return ['anyOf', 'is', 'isNot', 'empty', 'filled']
    case 'link':
      return ['contains', 'containsNot', 'empty', 'filled']
    case 'number':
    case 'rating':
    case 'counter':
    case 'date':
    case 'madeAt':
      return ['is', 'isNot', 'more', 'less', 'atLeast', 'atMost', 'empty', 'filled']
    default:
      return ['contains', 'containsNot', 'is', 'isNot', 'more', 'less', 'empty', 'filled']
  }
}
/** What a new record needs so that it shows in this view. */
export function startValues(table: Table, view: View): Record<string, Json> {
  const values: Record<string, Json> = {}
  if (view.filter !== undefined && (view.filter.match === 'all' || view.filter.rules.length === 1))
    for (const { field: id, test, value } of view.filter.rules) {
      const field = table.fields[id]
      if (field === undefined || isWorkedOut(field) || value === undefined) continue
      if (test === 'is' && !(isDay(field) && String(value).startsWith('today'))) values[id] = value as Json
      if (test === 'anyOf' && Array.isArray(value)) values[id] = value.slice(0, 1)
    }
  return values
}
export const changeView = (table: Table, view: View, parts: Readonly<Record<string, unknown>>): RawEdit => ({
  edit: 'changeView',
  table: table.id,
  view: view.id,
  ...parts,
})
/** A click on a link or button inside a card is not a click on the card. */
export const isOnControl = (target: EventTarget): boolean =>
  target instanceof Element && target.closest('a, button, input, select, textarea, [popover]') !== null
