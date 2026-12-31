/** What the database holds as text. */
import { Result, Schema } from 'effect'

const decode = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown))
/** Only what this server wrote is read with it, so text that is not JSON is a bug, and not something to answer. */
export function fromJson(text: string): unknown {
  const given = decode(text)
  if (Result.isSuccess(given)) return given.success
  throw new Error('What is stored here is not JSON', { cause: given.failure })
}
