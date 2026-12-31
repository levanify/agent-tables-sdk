/** What the routes share: reading a request and writing the answer to it. */

import { isRefusal, type Refusal } from '@agent-tables/engine'
import { explain, loosely, strictly } from '@agent-tables/engine/schema'
import { Result, type Schema, type SchemaIssue } from 'effect'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { statusOf } from './refusals.ts'

export const answer = (c: Context, result: object | undefined | Refusal) =>
  isRefusal(result)
    ? c.json({ refused: result.refused, message: result.message }, statusOf(result))
    : c.json(result ?? {})
/** What a request brought does not fit. */
export class WrongInput extends Error {}
/** What somebody sent, or a `WrongInput` that says the first thing that is wrong with it. */
export function checked<T>(read: Result.Result<T, Schema.SchemaError | SchemaIssue.Issue>): T {
  if (Result.isSuccess(read)) return read.success
  throw new WrongInput(explain(read.failure)[0]?.message ?? 'Check what you sent')
}
/** Fields that are not known are left out. */
export const body = async <T>(c: Context, shape: Schema.ConstraintDecoder<T>): Promise<T> =>
  checked(loosely(shape)(await c.req.json()))
/** Fields that are not known are refused. */
export const exactBody = async <T>(c: Context, shape: Schema.ConstraintDecoder<T>): Promise<T> =>
  checked(strictly(shape)(await c.req.json()))
/** Refuses a body that is larger, before or while it is read. */
export const atMost = (megabytes: number) =>
  bodyLimit({
    maxSize: megabytes * 1024 * 1024,
    onError: (c) => c.json({ refused: 'too_large', message: 'Send less at a time' }, 413),
  })
/** Headers hold no letters beyond ASCII, so the name comes percent-encoded. */
export function nameSent(c: Context): string {
  const text = c.req.header('X-File-Name') ?? ''
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
