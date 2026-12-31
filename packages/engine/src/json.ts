/** JSON that somebody wrote, which can be anything. */
import { Result, Schema } from 'effect'

const decode = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown))
/** Undefined if it is not JSON. */
export const jsonIn = (text: string): unknown => Result.getOrUndefined(decode(text))
