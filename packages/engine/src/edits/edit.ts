import { Result, Schema } from 'effect'
import type { Base, Table } from '../model.ts'
import { isRefusal, type Refusal, type Role, refuse } from '../refusal.ts'
import { type Fields, inputOf, strictly, text, wrongWith } from '../schema.ts'
import { apply, type Json, type Put, same, valueAt } from '../tree.ts'
import { find } from '../values.ts'

export interface Context {
  /** Makes IDs. The page and the server make the same ones for the same change. */
  readonly id: (prefix: string) => string
  readonly by: string
  readonly byName: string
  readonly isOwner: boolean
  readonly now: string
  /** The values come from AI, for an AI field. */
  readonly isAi?: boolean
}
export type Run = (base: Base, input: unknown, context: Context) => readonly Put[] | Refusal
export interface Edit {
  readonly name: string
  readonly says: string
  readonly role: Role
  readonly input: Schema.Codec<object, unknown>
  readonly example: object
  readonly run: Run
}
export function edit<Shape extends Fields>(
  about: Pick<Edit, 'name' | 'says' | 'example'> & { readonly role?: Role },
  shape: Shape,
  run: (puts: Puts, input: Schema.Struct.Type<Shape>, context: Context) => Refusal | undefined | readonly Put[],
): Edit {
  const input = inputOf(shape),
    read = strictly(input)
  return {
    role: 'editor',
    ...about,
    input,
    run: (base, given, context) => {
      const asked = read(given)
      if (Result.isFailure(asked)) return refuse('invalid', `${about.name}: ${wrongWith(asked.failure)}`)
      const puts = new Puts(base),
        result = run(puts, asked.success, context)
      return isRefusal(result) ? result : (result ?? puts.done())
    },
  }
}

/** Collects what one edit changes. Setting a place twice leaves one step. */
export class Puts {
  readonly base: Base
  readonly #next = new Map<string, Json>()
  constructor(base: Base) {
    this.base = base
  }
  now(at: string): Json {
    return this.#next.has(at) ? (this.#next.get(at) ?? null) : valueAt(this.base as unknown as Json, at)
  }
  set(at: string, value: object | string | number | boolean | null): void {
    this.#next.set(at, value as Json)
  }
  done(): readonly Put[] {
    return [...this.#next].flatMap(([at, after]) => {
      const before = valueAt(this.base as unknown as Json, at)
      return same(before, after) ? [] : [{ at, before, after }]
    })
  }
}
/** Runs several steps where each one builds on the one before. */
export function chain(
  base: Base,
  steps: readonly ((base: Base) => readonly Put[] | Refusal)[],
): readonly Put[] | Refusal {
  const all: Put[] = []
  let now = base
  for (const step of steps) {
    const puts = step(now)
    if (isRefusal(puts)) return puts
    const next = apply(now, puts)
    if (isRefusal(next)) return next
    all.push(...puts)
    now = next
  }
  return all
}

/** Turns each name into an ID, or says which one is wrong. */
export function each<From, To>(list: readonly From[], turn: (one: From) => To | Refusal): readonly To[] | Refusal {
  const done: To[] = []
  for (const one of list) {
    const next = turn(one)
    if (isRefusal(next)) return next
    done.push(next)
  }
  return done
}
export const tableIn = (base: Base, key: string): Table | Refusal => find('table', base.tables, key)
export const key = text(300, 1)
export const tableKey = key.annotate({ description: 'The ID or name of a table' })
export const fieldKey = key.annotate({ description: 'The ID or name of a field' })
export const values = Schema.Record(Schema.String, Schema.Json).annotate({
  description: 'Field names or IDs, each with its value. Null makes it blank',
})
export const ownId = Schema.optional(text(62)).annotate({
  description: 'Your own ID for it, so a later edit in the same batch can use it',
})
export const beforeOne = Schema.NullOr(key)
export const before = Schema.optional(beforeOne).annotate({
  description: 'Put it before this one. Null puts it last',
})

export function idFor(
  given: string | undefined,
  schema: Schema.Codec<string>,
  prefix: string,
  taken: Readonly<Record<string, unknown>>,
  context: Context,
): string | Refusal {
  if (given === undefined) {
    for (;;) {
      const id = context.id(prefix)
      if (!Object.hasOwn(taken, id)) return id
    }
  }
  if (!Schema.is(schema)(given))
    return refuse('invalid', `"${given}" cannot be an ID here. Use ${prefix} and then 1 to 60 letters or digits`)
  return Object.hasOwn(taken, given) ? refuse('invalid', `${given} is taken already`) : given
}

interface Placed {
  readonly id: string
  readonly name?: string
  readonly order: number
}
export const last = (items: readonly Placed[]): number => (items.at(-1)?.order ?? 0) + 1
/** Orders that put these before one of the others. Everything is numbered anew when there is no room left. */
export function placeBefore(
  items: readonly Placed[],
  moved: readonly string[],
  target: string | null,
): ReadonlyMap<string, number> | Refusal {
  const rest = items.filter(({ id }) => !moved.includes(id)),
    named = rest.findIndex(({ name }) => name !== undefined && name.toLowerCase() === target?.toLowerCase()),
    exact = rest.findIndex(({ id }) => id === target),
    at = target === null ? rest.length : exact < 0 ? named : exact
  if (at < 0)
    return moved.includes(target ?? '') ? new Map() : refuse('not_there', `There is no ${target} to put it before`)
  const low = rest[at - 1]?.order ?? (rest[at]?.order ?? 1) - moved.length - 1,
    high = rest[at]?.order ?? low + moved.length + 1,
    step = (high - low) / (moved.length + 1)
  if (step > 1e-7) return new Map(moved.map((id, index) => [id, low + step * (index + 1)]))
  const all = [...rest.slice(0, at).map(({ id }) => id), ...moved, ...rest.slice(at).map(({ id }) => id)]
  return new Map(all.map((id, index) => [id, index + 1]))
}
