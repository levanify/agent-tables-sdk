import {
  type Base,
  daysOf,
  type Field,
  type Filter,
  fieldsIn,
  howOf,
  type Json,
  type Kind,
  type RawEdit,
  type RollupHow,
  type Rule,
  showsEach,
  type Table,
  type Value,
  type View,
} from '@agent-tables/engine'
import type { KeyboardEvent } from 'react'
import type { MayWrite } from '../cells/base-now.ts'
import type { BaseHost } from '../host.ts'
import { say } from '../words/say.ts'

export const kindNames = (): Readonly<Record<Kind, string>> => ({
  text: say('Text'),
  long: say('Long text'),
  number: say('Number'),
  choice: say('One choice'),
  choices: say('Several choices'),
  date: say('Date'),
  checkbox: say('Checkbox'),
  rating: say('Rating'),
  email: say('Email'),
  url: say('Web address'),
  phone: say('Phone'),
  link: say('Link to records'),
  files: say('Files'),
  rollup: say('Rollup of a link'),
  formula: say('Formula'),
  counter: say('Number of the record'),
  madeAt: say('Made at'),
  madeBy: say('Made by'),
  person: say('Person'),
  changedAt: say('Last changed at'),
  changedBy: say('Last changed by'),
  duration: say('Length of time'),
  barcode: say('Barcode'),
  button: say('Button'),
  lookup: say('Lookup of a link'),
  location: say('Location'),
  signature: say('Signature'),
  match: say('Values from another table'),
})
export const howNames = (): Readonly<Record<RollupHow, string>> => ({
  count: say('Count'),
  sum: say('Sum'),
  average: say('Average'),
  min: say('Smallest'),
  max: say('Largest'),
  list: say('List without repeats'),
  joined: say('All as text'),
  median: say('Median'),
  range: say('Largest minus smallest'),
  unique: say('Count of different values'),
  filled: say('Count of filled'),
  all: say('All of them are on or filled'),
  any: say('Any of them is on or filled'),
})
export const testNames = (): Readonly<Record<Rule['test'], string>> => ({
  is: say('is'),
  isNot: say('is not'),
  contains: say('contains'),
  containsNot: say('does not contain'),
  more: say('is more than'),
  less: say('is less than'),
  atLeast: say('is at least'),
  atMost: say('is at most'),
  anyOf: say('is any of'),
  empty: say('is blank'),
  filled: say('is not blank'),
  noneOf: say('is none of'),
  allOf: say('has all of'),
  startsWith: say('starts with'),
  endsWith: say('ends with'),
  between: say('is between'),
  hasPoint: say('has a point'),
  noPoint: say('has no point'),
  near: say('is close to'),
})
const lists = (): Partial<Readonly<Record<Rule['test'], string>>> => ({
  is: say('is exactly'),
  isNot: say('is not exactly'),
  anyOf: say('has any of'),
  noneOf: say('has none of'),
})
const dates = (): Partial<Readonly<Record<Rule['test'], string>>> => ({
  more: say('is after'),
  less: say('is before'),
  atLeast: say('is on or after'),
  atMost: say('is on or before'),
})
export const isDay = (field: Field): boolean =>
  field.kind === 'date' || field.kind === 'madeAt' || field.kind === 'changedAt'
export const testName = (field: Field, test: Rule['test']): string =>
  (isDay(field)
    ? dates()[test]
    : field.kind === 'choices' || field.kind === 'link' || field.kind === 'person'
      ? lists()[test]
      : undefined) ?? testNames()[test]
export function testsFor(field: Field): readonly Rule['test'][] {
  switch (field.kind) {
    case 'checkbox':
      return ['is']
    case 'choice':
      return ['is', 'isNot', 'anyOf', 'noneOf', 'empty', 'filled']
    case 'choices':
      return ['anyOf', 'allOf', 'noneOf', 'is', 'isNot', 'empty', 'filled']
    case 'person':
      return ['anyOf', 'noneOf', 'is', 'isNot', 'empty', 'filled']
    case 'link':
      return ['contains', 'containsNot', 'anyOf', 'allOf', 'noneOf', 'is', 'isNot', 'empty', 'filled']
    case 'files':
    case 'lookup':
    case 'button':
      return ['contains', 'containsNot', 'empty', 'filled']
    case 'number':
    case 'rating':
    case 'counter':
    case 'date':
    case 'madeAt':
    case 'changedAt':
    case 'duration':
      return ['is', 'isNot', 'more', 'less', 'atLeast', 'atMost', 'between', 'empty', 'filled']
    case 'signature':
      return ['filled', 'empty']
    case 'location':
      return ['contains', 'containsNot', 'near', 'hasPoint', 'noPoint', 'is', 'isNot', 'empty', 'filled']
    case 'match':
    case 'rollup':
      if (showsEach(field)) return ['contains', 'containsNot', 'empty', 'filled']
      return isYesOrNo(field) ? ['is', 'empty', 'filled'] : testsForText(field)
    default:
      return testsForText(field)
  }
}
const testsForText = (field: Field): readonly Rule['test'][] => [
  'contains',
  'containsNot',
  'startsWith',
  'endsWith',
  'is',
  'isNot',
  'more',
  'less',
  // Only what is worked out can hold numbers here.
  ...(field.kind === 'formula' || howOf(field) !== undefined ? (['between'] as const) : []),
  'empty',
  'filled',
]
/** A rollup that says whether all or any of the linked records are ticked. */
export const isYesOrNo = (field: Field): boolean =>
  field.kind === 'checkbox' || howOf(field) === 'all' || howOf(field) === 'any'
/** A new rule about a field, for somebody to finish. */
export const freshRule = (field: Field): Rule => ({
  field: field.id,
  test: testsFor(field)[0] ?? 'is',
  ...(isYesOrNo(field) ? { value: true } : {}),
})
/** What the value of a rule is: words, one thing the field holds, or several. */
export function shapeOf(field: Field, test: Rule['test']): 'none' | 'words' | 'one' | 'several' {
  if (test === 'empty' || test === 'filled' || test === 'hasPoint' || test === 'noPoint') return 'none'
  if (test === 'contains' || test === 'containsNot' || test === 'startsWith' || test === 'endsWith') return 'words'
  if (test === 'anyOf' || test === 'noneOf' || test === 'allOf' || ['choices', 'link', 'person'].includes(field.kind))
    return 'several'
  return 'one'
}
/** The rule with another test. What was written stays where it still makes sense. */
export function withTest(field: Field, { test: before, value, to }: Rule, test: Rule['test']): Rule {
  const was = shapeOf(field, before),
    next = shapeOf(field, test),
    // Text is written the same way for every test.
    isText = !['choice', 'choices', 'link', 'person'].includes(field.kind) && was !== 'none' && next !== 'none'
  const kept =
    was === next || isText
      ? value
      : was === 'one' && next === 'several' && typeof value === 'string'
        ? [value]
        : was === 'several' && next === 'one' && Array.isArray(value)
          ? (value as readonly string[])[0]
          : undefined
  return {
    field: field.id,
    test,
    ...(kept === undefined ? {} : { value: kept }),
    ...(test === 'near' ? { to: before === 'near' && to !== undefined ? to : 10 } : {}),
    ...(test === 'between' && before === 'between' && to !== undefined ? { to } : {}),
  }
}
/** The rules a record has to pass whatever else it passes. One of several ways in is not among them. */
const needed = ({ match, rules, groups = [] }: Filter): readonly Rule[] =>
  match === 'all' || rules.length + groups.length < 2 ? [...rules, ...groups.flatMap(needed)] : []
function startValue(base: Base, field: Field, test: Rule['test'], value: Value): Json | undefined {
  if (field.kind === 'choice' || field.kind === 'choices' || field.kind === 'link' || field.kind === 'person') {
    if (test !== 'is' && test !== 'anyOf' && test !== 'allOf') return undefined
    const isThere = (id: string) =>
      field.kind === 'link'
        ? base.tables[field.table]?.records[id] !== undefined
        : field.kind === 'person'
          ? base.people?.[id] !== undefined
          : field.options.some((option) => option.id === id)
    const ids = (Array.isArray(value) ? (value as readonly string[]) : [String(value)]).filter(isThere)
    if (field.kind === 'choice') return ids[0]
    const isOne =
      test === 'anyOf' || (field.kind === 'link' && field.single) || (field.kind === 'person' && !field.many)
    return ids.length === 0 ? undefined : isOne ? ids.slice(0, 1) : ids
  }
  if (test !== 'is') return undefined
  const days = isDay(field) ? daysOf(value, base.zone) : undefined
  return days === undefined ? (value as Json) : days.from === days.to ? days.from : undefined
}
/** What a new record needs so that it shows in this view. */
export function startValues(table: Table, view: View, base: Base, mayWrite: MayWrite): Record<string, Json> {
  const values: Record<string, Json> = {}
  for (const { field: id, test, value } of view.filter === undefined ? [] : needed(view.filter)) {
    const field = table.fields[id]
    if (field === undefined || !mayWrite(table, field) || value === undefined) continue
    const start = startValue(base, field, test, value),
      before = values[id]
    if (start !== undefined)
      values[id] = Array.isArray(start) && Array.isArray(before) ? [...new Set([...before, ...start])] : start
  }
  return values
}
export const changeView = (table: Table, view: View, parts: Readonly<Record<string, unknown>>): RawEdit => ({
  edit: 'changeView',
  table: table.id,
  view: view.id,
  ...parts,
})
/** The fields of a view with one of them put before another, or last. The first field of the table stays first. */
export function orderWith(table: Table, view: View, field: string, before: string | null): readonly string[] {
  const rest = fieldsIn(table, view)
      .map(({ id }) => id)
      .filter((id) => id !== field),
    at = before === null ? rest.length : rest.indexOf(before)
  return [...rest.slice(0, at), field, ...rest.slice(at)]
}
/** A click on a link or button inside a card is not a click on the card. */
export const isOnControl = (target: EventTarget): boolean =>
  target instanceof Element && target.closest('a, button, input, select, textarea, [popover]') !== null
/** Undo and redo from the keyboard, anywhere in a base. */
export const undoKeys =
  (host: BaseHost) =>
  (event: KeyboardEvent): void => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
    // A box that is being typed in has its own undo.
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
    event.preventDefault()
    void (event.shiftKey ? host.redo() : host.undo())
  }
