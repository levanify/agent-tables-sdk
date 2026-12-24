import type { z } from 'zod'
import { rulesIn } from '../filters.ts'
import { parseFormula } from '../formula.ts'
import { type Base, type Field, type FieldOf, type Filter, field, type Kind, type Table, type Value } from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import type { Json } from '../tree.ts'
import { valueIn } from '../values.ts'
import { dayAsked } from './keeping.ts'
import { filterIn, type filterInput, heldBy } from './screens.ts'

/** Only the parts that say something. */
export const given = <Parts extends object>(parts: Parts) =>
  Object.fromEntries(Object.entries(parts).filter(([, part]) => part !== undefined && part !== null)) as {
    -readonly [Part in keyof Parts]?: NonNullable<Parts[Part]>
  }
const shapes = new Map<Kind, object>(
  field.options.map((one) => {
    const { shape } = one.unwrap()
    return [shape.kind.value, shape]
  }),
)
export const fieldTakes = (kind: Kind, part: 'default' | 'unique' | 'ai'): boolean => part in (shapes.get(kind) ?? {})

/** The filter of a rollup, lookup or link, about the records of the other table. Rules about deleted fields go. */
export function countingIn(
  base: Base,
  target: Table,
  input: z.output<typeof filterInput> | Filter | null | undefined,
  old: Field | undefined,
): Pick<FieldOf<'rollup'>, 'filter'> | Refusal {
  if (input === undefined || input === null) return {}
  const held = heldBy(old !== undefined && 'filter' in old ? old.filter : undefined),
    filter = filterIn(base, target, input, held)
  return isRefusal(filter) ? filter : rulesIn(filter).length === 0 ? {} : { filter }
}

/** Says no to an address that starts as something else than http or https, whatever the fields in it hold. */
export function addressProblem(formula: string): Refusal | undefined {
  let first = parseFormula(formula)
  while (!isRefusal(first) && first.kind === 'call' && first.name === '&' && first.args[0] !== undefined)
    first = first.args[0]
  if (isRefusal(first)) return first
  const start =
    first.kind === 'value'
      ? String(first.value ?? '')
          .trim()
          .toLowerCase()
      : ''
  return /^https?:\/\//.test(start) || 'http://'.startsWith(start) || 'https://'.startsWith(start)
    ? undefined
    : refuse('invalid', 'The address of a button has to start with https:// or http://')
}

const isBlank = (value: unknown): boolean =>
  value === null || value === '' || (Array.isArray(value) && value.length === 0)
function defaultIn(base: Base, field: Field, input: Json): Value | null | Refusal {
  if (field.kind === 'date') return dayAsked(input) ?? valueIn(base, field, input)
  if (field.kind !== 'person') return valueIn(base, field, input)
  const list = typeof input === 'string' ? input.split(',').map((name) => name.trim()) : input,
    others = Array.isArray(list) ? list.filter((one) => one !== 'me') : list,
    read = isBlank(others) ? [] : valueIn(base, field, others)
  if (isRefusal(read) || !Array.isArray(read)) return read
  const all = Array.isArray(list) && list.includes('me') ? ['me', ...(read as readonly string[])] : read
  return all.length > 1 && !field.many ? refuse('invalid', `${field.name} takes one person`) : all
}
/** Adds what every kind of field can have. What an older setting left behind and no longer fits is dropped. */
export function withOptions(
  base: Base,
  made: Field,
  input: {
    readonly description?: string | undefined
    readonly default?: Json | undefined
    readonly unique?: boolean | undefined
  },
  old: Field | undefined,
): Field | Refusal {
  const was = old !== undefined && 'default' in old ? old.default : undefined,
    description = input.description?.trim()
  let next: Field = { ...made, ...(description === undefined || description === '' ? {} : { description }) }
  if (input.unique === true) {
    if (fieldTakes(next.kind, 'unique')) next = { ...next, unique: true } as Field
    else if (old === undefined || !('unique' in old) || old.unique !== true)
      return refuse('invalid', 'Only text, email, url, phone and number fields can keep records from having the same')
  }
  if (input.default === undefined || isBlank(input.default)) return next
  const isKept = input.default === was
  const value = fieldTakes(next.kind, 'default')
    ? 'unique' in next && next.unique === true
      ? refuse('invalid', 'A default would give new records the same value, and no two may have the same here')
      : defaultIn(base, next, input.default)
    : refuse('invalid', `A ${next.kind} field takes no default`)
  if (isRefusal(value)) return isKept ? next : value
  return value === null ? next : ({ ...next, default: value } as Field)
}
