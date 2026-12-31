import { Schema } from 'effect'
import { newCircle } from './ai.ts'
import { builtOn } from './built-on.ts'
import { editNamed } from './edits/all.ts'
import type { Context } from './edits/edit.ts'
import { repeated, tooManyLinks } from './edits/limits.ts'
import type { Base } from './model.ts'
import { atLeast, isRefusal, type Refusal, type Role, refuse } from './refusal.ts'
import { int, keeping, stored, text } from './schema.ts'
import { syncedProblem } from './synced.ts'
import { apply, inverse, type Put, put, withoutOldStamps } from './tree.ts'

export const rawEdit = keeping({ edit: text(60) })
export interface RawEdit {
  readonly edit: string
  readonly [part: string]: unknown
}
export const change = Schema.Struct({
  id: Schema.String,
  revision: int,
  changeId: Schema.String,
  by: Schema.String,
  byName: Schema.String,
  via: Schema.Literals(['web', 'agent', 'form', 'workflow', 'ai', 'sync']),
  /** The page, key or program it came from. */
  session: Schema.String,
  at: Schema.String,
  undoes: Schema.optional(Schema.String),
  says: Schema.String,
  puts: Schema.Array(put),
})
export interface Change extends Omit<typeof change.Type, 'puts' | 'undoes'> {
  readonly undoes?: string | undefined
  readonly puts: readonly Put[]
}
const readAsChange = stored(change)
export const readChange = (input: unknown): Change => readAsChange(input)

/** The same IDs for the same change everywhere, so a page can show a new record before the server has it. */
export function idsFrom(changeId: string): Context['id'] {
  let high = 0xdeadbeef,
    low = 0x41c6ce57
  for (const letter of changeId) {
    const code = letter.codePointAt(0) ?? 0
    high = Math.imul(high ^ code, 2_654_435_761)
    low = Math.imul(low ^ code, 1_597_334_677)
  }
  high = Math.imul(high ^ (high >>> 16), 2_246_822_507) ^ Math.imul(low ^ (low >>> 13), 3_266_489_909)
  low = Math.imul(low ^ (low >>> 16), 2_246_822_507) ^ Math.imul(high ^ (high >>> 13), 3_266_489_909)
  const seed = (high >>> 0).toString(36).padStart(7, '0') + (low >>> 0).toString(36).padStart(7, '0')
  let count = 0
  return (prefix) => `${prefix}${seed}${(count++).toString(36)}`
}

export interface Done {
  readonly base: Base
  readonly puts: readonly Put[]
}
/** Works out one edit of a batch. */
export function step(
  base: Base,
  { edit: name, ...input }: RawEdit,
  context: Context,
  role: Role,
): readonly Put[] | Refusal {
  const edit = editNamed.get(name)
  if (edit === undefined) return refuse('invalid', `There is no edit called ${name}`)
  if (!atLeast(role, edit.role)) return refuse('not_allowed', `You are ${role} here, and ${name} needs ${edit.role}`)
  const made = edit.run(base, input, context)
  return isRefusal(made) ? made : (syncedProblem(base, made) ?? made)
}
export const whichOf = (edits: readonly RawEdit[], index: number): string =>
  edits.length === 1 ? '' : `Edit ${index + 1} of ${edits.length}: `
/** Works out a batch of edits, all or none. */
export function request(base: Base, edits: readonly RawEdit[], context: Context, role: Role): Done | Refusal {
  const puts: Put[] = []
  let now = base
  for (const [index, one] of edits.entries()) {
    const made = step(now, one, context, role)
    if (isRefusal(made)) return refuse(made.refused, whichOf(edits, index) + made.message)
    const next = apply(now, made)
    if (isRefusal(next)) return next
    puts.push(...made)
    now = next
  }
  const no = repeated(now, puts) ?? tooManyLinks(now, puts) ?? newCircle(base, now, puts)
  if (no !== undefined) return no
  return puts.length === 0 ? refuse('no_change', 'That changes nothing') : { base: now, puts }
}
export function undoOf(base: Base, change: Pick<Change, 'puts'>): Done | Refusal {
  const done = takenBack(base, change)
  if (isRefusal(done)) return done
  return builtOn(base, done.base, done.puts) ? changedSince : (syncedProblem(base, done.puts) ?? done)
}
const changedSince = refuse('changed_since', 'Somebody changed this afterwards, so it can no longer be undone')
/** The same for going back to an earlier version, which also passes what came from elsewhere. */
export function takenBack(base: Base, { puts }: Pick<Change, 'puts'>): Done | Refusal {
  const back = inverse(withoutOldStamps(base, puts)),
    next = apply(base, back)
  return isRefusal(next) ? changedSince : (repeated(next, back) ?? { base: next, puts: back })
}
/** Several changes as one that has the same result. */
export function together(changes: readonly Pick<Change, 'puts'>[]): readonly Put[] {
  return changes.flatMap(({ puts }) => puts)
}
