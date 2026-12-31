/** The kinds of input that this product takes. What Effect has itself is used as it is. */
import { Schema, type SchemaIssue } from 'effect'
import { explain, problemText } from './shape/explain.ts'
import { int, nothing, reading, trimmed } from './shape/fields.ts'

export {
  dropping,
  email,
  int,
  isoDate,
  isoDateTime,
  isoDateTimeOffset,
  keeping,
  oneOf as byTag,
  record as recordOf,
  telling,
  trimmed,
  urlOf,
  withDefault,
} from './shape/fields.ts'

export { type Problem, problemText } from './shape/explain.ts'
export { inputJsonSchema } from './shape/json-schema.ts'

export type Fields = Schema.Struct.Fields
/** Text with at most so many characters. An emoji is one character. */
export const text = (most: number, least = 0) =>
  least === 0 ? Schema.String.check(atMost(most)) : Schema.String.check(atLeast(least), atMost(most))
/** The same without the white space around it. */
export const trimmedText = (most: number, least = 0) =>
  least === 0 ? trimmed.check(atMost(most)) : trimmed.check(atLeast(least), atMost(most))
const atLeast = (count: number) => Schema.isMinCodePoints(count),
  atMost = (count: number) => Schema.isMaxCodePoints(count)
export const whole = (least: number, most: number) =>
  int.check(Schema.isGreaterThanOrEqualTo(least), Schema.isLessThanOrEqualTo(most))
export const list = <Item extends Schema.Constraint>(item: Item, most: number, least = 0) =>
  least === 0
    ? Schema.Array(item).check(Schema.isMaxLength(most))
    : Schema.Array(item).check(Schema.isMinLength(least), Schema.isMaxLength(most))
/** The choices that are left. */
export const without = <const All extends string, const Gone extends All>(all: readonly All[], gone: readonly Gone[]) =>
  all.filter((one): one is Exclude<All, Gone> => !gone.some((other) => other === one))

/** Reads what somebody sends. A field that is not known is refused. */
export const strictly = <T>(schema: Schema.ConstraintDecoder<T>) => Schema.decodeUnknownResult(schema, reading)
/** Reads what this product or another program wrote. A field that is not known is left out. */
export const loosely = <T>(schema: Schema.ConstraintDecoder<T>) =>
  Schema.decodeUnknownResult(schema, { ...reading, onExcessProperty: 'ignore' })
/** What is wrong with it, one line for each problem. */
export const wrongWith = (error: Schema.SchemaError | SchemaIssue.Issue): string => problemText(explain(error))
/** Reads what this product saved itself. Anything else there is a mistake in it, so it throws. */
export const stored = <T>(schema: Schema.ConstraintDecoder<T>) =>
  Schema.decodeUnknownSync(schema, { onExcessProperty: 'ignore' })
/** The input of an action or an edit. Without any fields it takes none, where `Schema.Struct({})` would take everything. */
export function inputOf<Shape extends Fields>(shape: Shape): Schema.Codec<Schema.Struct.Type<Shape>, unknown> {
  const all = Object.keys(shape).length === 0 ? nothing : Schema.Struct(shape)
  // The compiler cannot see through fields that it does not know yet. None of them needs a service to be read.
  return all as Schema.Top as Schema.Codec<Schema.Struct.Type<Shape>, unknown>
}
