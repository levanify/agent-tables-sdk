/** What the routes share: reading a request, and writing the answer to it. */
import type { Respond as OfAccess } from '@agent-access/client/effect'
import { type Ask, type Refusal, type Respond, type Route, route } from '@agent-kit/product/effect'
import { Context, Effect, Stream } from 'effect'
import { Asked, type Broken, outward } from '../actions/action.ts'
import type { Kept } from '../actions/page/asking.ts'
import { type Fails, TooLarge } from '../data/refusals.ts'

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
export const bodyOf = ({ code, message }: Pick<Refusal, 'code' | 'message'>) => ({ refused: code, message })
export const no = (refusal: Refusal, headers?: Readonly<Record<string, string>>) =>
  json(bodyOf(refusal), refusal.status, headers)

export const tooLarge = new TooLarge({ message: 'Send less at a time' })

/** Why a body ended too early. The error around it says the whole address, and a secret can be in that. */
const whyBroken = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'cause' in error && error.cause instanceof Error
    ? error.cause
    : 'The body broke off'
/** Reads the body, and stops where it is larger than `most` bytes. */
export const held = Effect.fnUntraced(function* (
  { request }: Question,
  most: number,
  refusal: TooLarge | Broken = tooLarge,
): Effect.fn.Return<Sent['Service'], TooLarge | Broken> {
  const { body, headers } = request
  if (body === null) return { bytes: new Uint8Array(), text: '' }
  if (!headers.has('Transfer-Encoding') && Number.parseInt(headers.get('Content-Length') ?? '0', 10) > most)
    return yield* refusal
  const parts: Uint8Array[] = []
  let size = 0
  yield* Stream.fromReadableStream({ evaluate: () => body, onError: whyBroken }).pipe(
    Stream.orDie,
    Stream.runForEach((part: Uint8Array) => {
      size += part.byteLength
      if (size > most) return Effect.fail(refusal)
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

/** A named part of the path. Its route is not found without it. */
export const part = ({ params }: Question, name: string) => params[name] ?? ''

export const keepable = ({ header }: Question, { print, headers, content }: Kept) => {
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
