/** What the routes share: reading a request and writing the answer to it. */
import { isRefusal, type Refusal } from '@agent-tables/engine'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { z } from 'zod'
import { statusOf } from './refusals.ts'

export const answer = (c: Context, result: object | undefined | Refusal) =>
  isRefusal(result)
    ? c.json({ refused: result.refused, message: result.message }, statusOf(result))
    : c.json(result ?? {})
export async function body<Shape extends z.ZodType>(c: Context, shape: Shape): Promise<z.output<Shape>> {
  return shape.parse(await c.req.json())
}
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
