/** Reads what somebody sent, or says what is wrong with it first. */
import { explain, int, loosely, strictly } from '@agent-tables/engine/schema'
import { Effect, Result, Schema, SchemaGetter, type SchemaIssue } from 'effect'
import { Invalid, refuse } from '../data/refusals.ts'

export const notJson = new Invalid({ message: 'Send JSON' })
const inJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))
export const parsed = (text: string): Effect.Effect<unknown, Invalid> => Effect.mapError(inJson(text), () => notJson)

const checked = <T>(read: Result.Result<T, Schema.SchemaError | SchemaIssue.Issue>): Effect.Effect<T, Invalid> =>
  Result.isSuccess(read)
    ? Effect.succeed(read.success)
    : refuse('invalid', explain(read.failure)[0]?.message ?? 'Check what you sent')
/** Fields that are not known are left out. */
export const known = <T>(shape: Schema.ConstraintDecoder<T>, given: unknown) => checked(loosely(shape)(given))
/** Fields that are not known are refused. */
export const exactly = <T>(shape: Schema.ConstraintDecoder<T>, given: unknown) => checked(strictly(shape)(given))

/** A revision in a query, a header or a body, where it can be text. */
export const sentRevision = Schema.Unknown.pipe(
  Schema.decodeTo(int.check(Schema.isGreaterThanOrEqualTo(0)), {
    decode: SchemaGetter.transform(Number),
    encode: SchemaGetter.passthrough(),
  }),
)
const anyRecord = Schema.Record(Schema.String, Schema.Unknown)
/** What a program sends to an action, which reads each field itself. */
export const inputIn = (text: string) => Effect.flatMap(parsed(text), (given) => known(anyRecord, given))

/** The params of an MCP message, or all that is wrong with them. */
export const paramsIn = <T>(shape: Schema.ConstraintDecoder<T>, params: unknown) =>
  Result.mapError(loosely(shape)(params), explain)
