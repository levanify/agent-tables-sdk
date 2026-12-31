import { loosely, wrongWith } from '@agent-tables/engine/schema'
import { Effect, Result, Schema } from 'effect'

/** Nothing came back. The message is what the browser says about it. */
export class NoConnection extends Schema.TaggedError<NoConnection, { readonly brand: unique symbol }>()(
  'NoConnection',
  { message: Schema.String, cause: Schema.Defect() },
) {}
/** Something that a person asked for and that did not happen. The message is for people. */
export class NotDone extends Schema.TaggedError<NotDone, { readonly brand: unique symbol }>()('NotDone', {
  /** What the server answered. 0 if nothing came back, or if it had no part in it. */
  status: Schema.Finite,
  message: Schema.String,
}) {}
export interface Came {
  readonly ok: boolean
  readonly status: number
  readonly headers: Headers
  /** Undefined if it was no JSON. */
  readonly answer: unknown
  /** Why it was no JSON. */
  readonly problem?: string
}
const textOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

/** The one place where the pages send a request. It ends when nobody waits for it any more. */
export const send = Effect.fnUntraced(function* (address: string, about: RequestInit = {}) {
  const response = yield* Effect.tryPromise({
    try: (signal) => fetch(address, { ...about, signal }),
    catch: (cause) => new NoConnection({ message: textOf(cause), cause }),
  })
  const { ok, status, headers } = response,
    read = yield* Effect.result(
      Effect.tryPromise({
        try: (): Promise<unknown> => response.json(),
        catch: (cause) => new NoConnection({ message: textOf(cause), cause }),
      }),
    )
  const came: Came = Result.isSuccess(read)
    ? { ok, status, headers, answer: read.success }
    : { ok, status, headers, answer: undefined, problem: read.failure.message }
  return came
})
/** The same for who does without it: undefined if nothing came back. */
export const tryToSend = (address: string, about?: RequestInit): Effect.Effect<Came | undefined> =>
  send(address, about).pipe(Effect.catchTag('NoConnection', () => Effect.succeed(undefined)))
/** What to send with a body that is JSON. */
export const posting = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const refused = loosely(Schema.Struct({ message: Schema.String }))
/** What the server says about something that it did not do. */
export const messageIn = (answer: unknown): string | undefined =>
  Result.match(refused(answer), { onSuccess: ({ message }) => message, onFailure: () => undefined })
/** An answer in the form that this page knows. */
export const readAs = <T>(shape: Schema.ConstraintDecoder<T>, { status, answer }: Came): Effect.Effect<T, NotDone> =>
  Effect.fromResult(
    Result.mapError(loosely(shape)(answer), (error) => new NotDone({ status, message: wrongWith(error) })),
  )
