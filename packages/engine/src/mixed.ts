import type { Base, Step, Table, Workflow } from './model.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import { find } from './values.ts'

/** What a step can take values from: the record that set the workflow off, and the steps before it. */
export interface Scope {
  readonly table: Table | undefined
  readonly steps: ReadonlyMap<string, Table>
  /** The scripts before it, which each leave an output. */
  readonly scripts: ReadonlySet<string>
  /** What came along with the trigger: the JSON of a webhook, or a comment. */
  readonly data: 'hook' | 'comment' | undefined
}
export const hasRecord = (when: Workflow['when']): boolean => when !== 'schedule' && when !== 'webhook'
export const scopeOf = (base: Base, { table, when }: Pick<Workflow, 'table' | 'when'>): Scope => ({
  table: hasRecord(when) ? base.tables[table] : undefined,
  steps: new Map(),
  scripts: new Set(),
  data: when === 'webhook' ? 'hook' : when === 'commented' ? 'comment' : undefined,
})
/** What the step after this one can use. The steps inside "if" and "repeat" are not seen from outside. */
export function afterStep(base: Base, scope: Scope, step: Step): Scope {
  if (step.kind === 'script') return { ...scope, scripts: new Set([...scope.scripts, step.id]) }
  const table = step.kind === 'find' || step.kind === 'add' ? base.tables[step.table] : undefined
  return step.id === undefined || table === undefined
    ? scope
    : { ...scope, steps: new Map([...scope.steps, [step.id, table]]) }
}
/** Steps in order, each followed by those inside it. */
export const allSteps = (steps: readonly Step[]): readonly Step[] =>
  steps.flatMap((step) => {
    if (step.kind === 'if') return [step, ...allSteps(step.yes), ...allSteps(step.no)]
    return step.kind === 'repeat' ? [step, ...allSteps(step.steps)] : [step]
  })
export const sourceOf = (scope: Scope, of: string | undefined): Table | undefined =>
  of === undefined ? scope.table : scope.steps.get(of)
export function sourceIn(scope: Scope, of: string | undefined): Table | Refusal {
  const table = sourceOf(scope, of)
  if (table !== undefined) return table
  if (of !== undefined) return refuse('not_there', `There is no step ${of} before this one that finds or adds records`)
  return refuse('invalid', 'This trigger comes without a record. Find records first, and name that step in "of"')
}

const places = /\{([^{}\n]+)\}/g
/** A place as it is kept. */
export type Place =
  | { readonly kind: 'record' }
  | { readonly kind: 'data'; readonly path: readonly string[] }
  | { readonly kind: 'field'; readonly of: string | undefined; readonly field: string }
  | { readonly kind: 'count'; readonly of: string }
  | { readonly kind: 'output'; readonly of: string; readonly path: readonly string[] }
function placeOf(inside: string): Place | undefined {
  if (inside === 'record') return { kind: 'record' }
  const data = /^(?:hook|comment)(?:\.(.+))?$/.exec(inside)
  if (data !== null) return { kind: 'data', path: data[1]?.split('.') ?? [] }
  const [, script, path] = /^(s_[A-Za-z0-9]+)\.output(?:\.(.+))?$/.exec(inside) ?? []
  if (script !== undefined) return { kind: 'output', of: script, path: path?.split('.') ?? [] }
  const [, of, field] = /^(?:(s_[A-Za-z0-9]+)(?:\.|$))?(f_[A-Za-z0-9]+)?$/.exec(inside) ?? []
  if (field !== undefined) return { kind: 'field', of, field }
  return of === undefined || inside !== of ? undefined : { kind: 'count', of }
}
function placeIn(scope: Scope, inside: string): string | Refusal {
  if (inside === 'record') {
    const from = sourceIn(scope, undefined)
    return isRefusal(from) ? from : inside
  }
  const [word = ''] = inside.split('.')
  if (word === 'hook' || word === 'comment')
    return word === scope.data
      ? inside
      : refuse('invalid', `{${inside}} is only there when a ${word === 'hook' ? 'webhook' : word} sets this off`)
  const of = /^s_[A-Za-z0-9]+/.exec(word)?.[0] === word ? word : undefined
  if (of !== undefined && scope.scripts.has(of))
    return /^\.output(\..+)?$/.test(inside.slice(of.length))
      ? inside
      : refuse(
          'invalid',
          `{${inside}}: what a script gives is {${of}.output} or a part of it, such as {${of}.output.total}`,
        )
  const table = sourceIn(scope, of)
  if (isRefusal(table)) return table
  if (of === inside) return inside
  const field = find('field', table.fields, of === undefined ? inside : inside.slice(of.length + 1))
  return isRefusal(field) ? field : of === undefined ? field.id : `${of}.${field.id}`
}
export const isMixed = (text: string): boolean => text.search(places) >= 0
/** Turns names in braces into IDs, or says which one is wrong. The braces of JSON stay as they are. */
export function mixedIn(scope: Scope, text: string): string | Refusal {
  let wrong: Refusal | undefined
  const kept = text.replaceAll(places, (all: string, inside: string) => {
    const place = placeIn(scope, inside.trim())
    if (!isRefusal(place)) return `{${place}}`
    if (!inside.includes('"')) wrong ??= place
    return all
  })
  return wrong ?? kept
}
/** The text with names in place of IDs. */
export const mixedShown = (scope: Scope, text: string): string =>
  text.replaceAll(places, (all: string, inside: string) => {
    const place = placeOf(inside)
    if (place?.kind !== 'field') return all
    const table = sourceOf(scope, place.of),
      name = table?.fields[place.field]?.name
    // A name that would be read as something else stays an ID.
    if (table === undefined || name === undefined) return all
    const shown = place.of === undefined ? name : `${place.of}.${name}`
    return placeIn(scope, shown) === inside && !/[{}\n"]/.test(name) ? `{${shown}}` : all
  })
/** The text with every place filled in. */
export const fill = (text: string, say: (place: Place) => string): string =>
  text.replaceAll(places, (all: string, inside: string) => {
    const place = placeOf(inside)
    return place === undefined ? all : say(place)
  })
/** The place, if the text is nothing else. */
export function onlyPlace(text: string): Place | undefined {
  const inside = /^\s*\{([^{}\n]+)\}\s*$/.exec(text)?.[1]
  return inside === undefined ? undefined : placeOf(inside)
}
