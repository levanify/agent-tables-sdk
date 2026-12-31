/** What the routes share: reading a request, and writing the answer to it. */
import type { Respond as OfAccess } from '@agent-access/client/effect'
import { type Ask, type Refusal, type Respond, type Route, route } from '@agent-kit/product/effect'
import { explain, loosely, strictly } from '@agent-tables/engine/schema'
import { Context, Effect, Result, Schema, type SchemaIssue, Stream } from 'effect'
import { Asked, outward } from '../actions/action.ts'
import { type Fails, Invalid, refuse, TooLarge } from '../data/refusals.ts'

/** A request without its body. Nobody reads one that is not held to a limit, so it comes from `Sent`. */
export type Question = Omit<Ask, 'text' | 'bytes' | 'json' | 'form'>
/** The body of a request, once it is sure who sent it and that it is not too large. */
export class Sent extends Context.Service<Sent, { readonly bytes: Uint8Array<ArrayBuffer>; readonly text: string }>()(
  'tables/Sent',
) {}
const megabyte = 1024 * 1024
export const usual = 12 * megabyte

/** Nothing that is answered is kept by a browser or a proxy, unless the answer says so itself. */
const unkept = { 'Cache-Control': 'no-store' }
export const json = (data: object | undefined, status = 200, headers: Readonly<Record<string, string>> = {}) =>
  Response.json(data ?? {}, { status, headers: { ...unkept, ...headers } })
/** The answer to what gives nothing back. */
export const done = <E, R>(work: Effect.Effect<unknown, E, R>) => Effect.map(work, () => json({}))
export const bodyOf = ({ code, message }: Pick<Refusal, 'code' | 'message'>) => ({ refused: code, message })
export const no = (refusal: Refusal, headers?: Readonly<Record<string, string>>) =>
  json(bodyOf(refusal), refusal.status, headers)

export const notJson = new Invalid({ message: 'Send JSON' })
export const tooLarge = new TooLarge({ message: 'Send less at a time' })

/** Reads the body, and stops where it is larger than `most` bytes. */
export const held = Effect.fnUntraced(function* (
  { request }: Question,
  most: number,
  message: string = tooLarge.message,
): Effect.fn.Return<Sent['Service'], TooLarge> {
  const refused = new TooLarge({ message })
  const { body, headers } = request
  if (body === null) return { bytes: new Uint8Array(), text: '' }
  if (!headers.has('Transfer-Encoding') && Number.parseInt(headers.get('Content-Length') ?? '0', 10) > most)
    return yield* refused
  const parts: Uint8Array[] = []
  let size = 0
  yield* Stream.fromReadableStream({ evaluate: () => body, onError: (error) => error }).pipe(
    Stream.orDie,
    Stream.runForEach((part: Uint8Array) => {
      size += part.byteLength
      if (size > most) return Effect.fail(refused)
      parts.push(part)
      return Effect.void
    }),
  )
  const bytes = new Uint8Array(Buffer.concat(parts))
  return { bytes, text: new TextDecoder().decode(bytes) }
})
/** The same request with the body that was read, for what works with a web `Request`. */
export const again = ({ request }: Question, { bytes }: Sent['Service']): Request =>
  request.body === null
    ? request
    : new Request(request.url, {
        method: request.method,
        headers: request.headers,
        signal: request.signal,
        body: bytes,
      })

/** What somebody sent, or what is wrong with it first. */
export const checked = <T>(
  read: Result.Result<T, Schema.SchemaError | SchemaIssue.Issue>,
): Effect.Effect<T, Invalid> =>
  Result.isSuccess(read)
    ? Effect.succeed(read.success)
    : refuse('invalid', explain(read.failure)[0]?.message ?? 'Check what you sent')
const inJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))
export const parsed = (text: string): Effect.Effect<unknown, Invalid> => Effect.mapError(inJson(text), () => notJson)
export const sentJson = Effect.flatMap(Sent, ({ text }) => parsed(text))
/** Fields that are not known are left out. */
export const body = <T>(shape: Schema.ConstraintDecoder<T>) =>
  Effect.flatMap(sentJson, (given) => checked(loosely(shape)(given)))
/** Fields that are not known are refused. */
export const exactBody = <T>(shape: Schema.ConstraintDecoder<T>) =>
  Effect.flatMap(sentJson, (given) => checked(strictly(shape)(given)))
/** Headers hold no letters beyond ASCII, so the name comes percent-encoded. */
export function nameSent({ header }: Question): string {
  const text = header('X-File-Name') ?? ''
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
/** A named part of the path. Its route is not found without it. */
export const part = ({ params }: Question, name: string) => params[name] ?? ''

/** Content that a browser may keep, if it asks each time whether it still is the same. */
export const keepable = <E, R>(
  { header }: Question,
  print: string,
  headers: Readonly<Record<string, string>>,
  content: Effect.Effect<BodyInit, E, R>,
) => {
  const tagged = { ...headers, ETag: `"${print}"` }
  return header('If-None-Match')?.includes(tagged.ETag) === true
    ? Effect.succeed(new Response(null, { status: 304, headers: tagged }))
    : Effect.map(content, (body) => new Response(body, { headers: tagged }))
}
export const csvFile = (csv: string, name: string) =>
  new Response(csv, {
    headers: {
      ...unkept,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
    },
  })

/** The address of a webhook has its secret in it, and so has a shared view. The log gets neither. */
export const shown = (path: string) => path.replace(/^(\/v1\/hooks\/[^/]*\/[^/]*\/|\/api\/views\/).*/, '$1...')
type Ends = Refusal | Fails | Respond | OfAccess
const isAnswer = (error: Ends): error is Respond | OfAccess => error._tag === 'Respond'
/** Ends a request with an answer, whatever came of the work. What nobody expected is only in the log. */
export const answered = <A, E extends Ends, R>(
  { request, url }: Question,
  work: Effect.Effect<A, E, R>,
): Effect.Effect<A | Response, never, R> =>
  outward(work).pipe(
    Effect.catch((error: Ends) => Effect.succeed(isAnswer(error) ? error.response : no(error))),
    Effect.provideService(Asked, `${request.method} ${shown(url.pathname)}`),
  )
/** A route that says no in the words of this product. */
export const on = <E extends Ends, R>(
  method: Parameters<typeof route>[0],
  path: `/${string}`,
  run: (ask: Question) => Effect.Effect<Response, E, R>,
): Route<R> => route(method, path, (ask) => answered(ask, run(ask)))
