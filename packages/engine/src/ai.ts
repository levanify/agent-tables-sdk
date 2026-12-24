import { cell, textOf } from './cells.ts'
import { rulesIn } from './filters.ts'
import { type AiSetting, type Base, type Field, isWorkedOut, nameField, type Row, type Table } from './model.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import type { Json, Put } from './tree.ts'
import { find } from './values.ts'

const places = /\{([^{}\n]+)\}/g
const placesKept = /\{(f_[A-Za-z0-9]+)\}/g
export const aiOf = (field: Field | undefined): AiSetting | undefined =>
  field !== undefined && 'ai' in field ? field.ai : undefined
/** Turns field names in braces into IDs, or says which one is wrong. The braces of JSON stay as they are. */
export function promptIn(table: Table, text: string): string | Refusal {
  let wrong: Refusal | undefined
  const kept = text.trim().replaceAll(places, (all: string, inside: string) => {
    if (inside.includes('"')) return all
    const field = find('field', table.fields, inside.trim())
    if (isRefusal(field)) wrong ??= field
    return isRefusal(field) ? all : `{${field.id}}`
  })
  if (wrong !== undefined) return wrong
  return kept.search(placesKept) < 0
    ? refuse('invalid', 'Put at least one field in the prompt that AI should read, such as {Name}')
    : kept
}
/** The prompt with something in place of each field. */
export const fillPrompt = ({ prompt }: Pick<AiSetting, 'prompt'>, say: (field: string) => string): string =>
  prompt.replaceAll(placesKept, (_all: string, id: string) => say(id))
/** The prompt in names, the way people and agents write it. */
export const promptShown = (table: Table, ai: Pick<AiSetting, 'prompt'>): string =>
  fillPrompt(ai, (id) => {
    const name = table.fields[id]?.name
    // A name that would be read as something else stays an ID.
    return `{${name === undefined || /[{}\n"]/.test(name) ? id : name}}`
  })
/** The fields a prompt reads. Some may be deleted by now. */
export const inputsOf = ({ prompt }: Pick<AiSetting, 'prompt'>): readonly string[] => [
  ...new Set([...prompt.matchAll(placesKept)].map(([, id = '']) => id)),
]
export const cellText = (base: Base, table: Table, row: Row, field: Field): string =>
  textOf(base, field, cell(base, table, row, field), table)

/** A short mark of a value. It tells whether a value is still the one that AI wrote, and is no secret. */
export function printOf(value: Json): string {
  let high = 0xdeadbeef,
    low = 0x41c6ce57
  const text = JSON.stringify(value)
  for (let at = 0; at < text.length; at++) {
    high = Math.imul(high ^ text.charCodeAt(at), 2_654_435_761)
    low = Math.imul(low ^ text.charCodeAt(at), 1_597_334_677)
  }
  return (high >>> 0).toString(36) + (low >>> 0).toString(36)
}
/** Whether AI wrote what is there now. What a person or a program wrote is theirs, and stays when the fields it was made from change. */
export function isByAi(row: Row, field: string): boolean {
  const value = row.values[field]
  return value !== undefined && row.ai?.[field] === printOf(value)
}

type Node = readonly [table: Table, field: string]
/** The fields that decide what this one holds. */
export function madeFrom(base: Base, table: Table, field: Field): readonly Node[] {
  const here = (ids: readonly string[]): readonly Node[] => ids.map((id) => [table, id])
  switch (field.kind) {
    case 'formula':
      return here(inputsOf({ prompt: field.formula }))
    case 'button':
      return here(inputsOf({ prompt: field.address }))
    case 'changedAt':
    case 'changedBy':
      return here(field.fields ?? Object.keys(table.fields).filter((id) => !isWorkedOut(table.fields[id] as Field)))
    case 'link': {
      // It is read by the names of its records.
      const target = base.tables[field.table],
        name = target === undefined ? undefined : nameField(target)
      return target === undefined || name === undefined ? [] : [[target, name.id]]
    }
    case 'lookup':
    case 'rollup': {
      const link = table.fields[field.link],
        target = link?.kind === 'link' ? base.tables[link.table] : undefined
      return target === undefined
        ? []
        : [field.field, ...rulesIn(field.filter).map((rule) => rule.field)].map((id) => [target, id] as const)
    }
    case 'match': {
      const target = base.tables[field.table],
        there = [
          field.field,
          ...field.pairs.map((pair) => pair.there),
          ...rulesIn(field.filter).map((one) => one.field),
        ]
      return [
        ...here(field.pairs.map((pair) => pair.here)),
        ...(target === undefined ? [] : there.map((id) => [target, id] as const)),
      ]
    }
    default: {
      const ai = aiOf(field)
      return ai === undefined ? [] : here(inputsOf(ai))
    }
  }
}
/** The way from an AI field back to itself, if there is one. */
export function circleOf(base: Base, table: Table, field: Field): readonly Field[] | undefined {
  const seen = new Set<string>()
  const walk = (of: Table, one: Field): readonly Field[] | undefined => {
    for (const [next, id] of madeFrom(base, of, one)) {
      const found = next.fields[id],
        key = `${next.id}/${id}`
      if (found === undefined) continue
      if (next.id === table.id && id === field.id) return [one]
      if (seen.has(key)) continue
      seen.add(key)
      const way = walk(next, found)
      if (way !== undefined) return [one, ...way]
    }
    return undefined
  }
  return walk(table, field)
}
export const aiFields = (base: Base): readonly (readonly [Table, Field])[] =>
  Object.values(base.tables).flatMap((table) =>
    Object.values(table.fields).flatMap((field) => (aiOf(field) === undefined ? [] : [[table, field] as const])),
  )
/** Says so when these steps make an AI field read, by whatever way, what it writes itself. */
export function newCircle(before: Base, after: Base, puts: readonly Put[]): Refusal | undefined {
  if (!puts.some(({ at }) => /^tables\/[^/]+(\/fields\/.+)?$/.test(at))) return undefined
  for (const [table, field] of aiFields(after)) {
    const way = circleOf(after, table, field)
    if (way === undefined) continue
    const was = before.tables[table.id],
      old = was?.fields[field.id]
    if (was !== undefined && old !== undefined && circleOf(before, was, old) !== undefined) continue
    const [, ...between] = way
    return refuse(
      'invalid',
      between.length === 0
        ? `AI cannot write ${field.name} from ${field.name} itself. Take it out of the prompt`
        : `AI would write ${field.name} from itself, by way of ${between.map(({ name }) => name).join(' and ')}`,
    )
  }
  return undefined
}
