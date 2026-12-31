import { type Json, type Refusal, refuse as refusal, sizeText } from '@agent-tables/engine'
import { Context, Effect, Latch, Layer, Schema, Stream } from 'effect'
import { orRefuse, type Refused, refuse } from '../data/refusals.ts'
import { type Answer, answerOf, jsonIn, noAnswer, notAllowed, type Request } from '../rules/sending.ts'

const longestSend = '10 seconds',
  longestRead = '20 seconds',
  /** In bytes. */
  mostToRead = 10_000_000,
  /** In letters, of an answer that is looked at. */
  mostOfAnswer = 100_000

class NoAnswer extends Schema.TaggedError<NoAnswer, { readonly brand: unique symbol }>()('NoAnswer', {}) {}
const partsOf = ({ body }: Response): Stream.Stream<Uint8Array, NoAnswer> =>
  body === null
    ? Stream.empty
    : Stream.fromReadableStream<Uint8Array, NoAnswer>({ evaluate: () => body, onError: () => new NoAnswer() })
/** The first part of an answer. The rest is not read, however long it is. */
const startOf = (response: Response) =>
  Effect.suspend(() => {
    let text = ''
    const reading = Stream.runForEachWhile(Stream.decodeText(partsOf(response)), (part) =>
      Effect.sync(() => {
        text += part
        return text.length <= mostOfAnswer
      }),
    )
    return Effect.map(reading, () => text)
  })
/** Nobody reads what else is in it. */
const letGo = ({ body }: Response) =>
  Effect.ignore(Effect.tryPromise({ try: () => body?.cancel() ?? Promise.resolve(), catch: () => new NoAnswer() }))

/** Requests to other servers. They go only to hosts on the list, follow no redirect, and end when the server stops. */
export class Post extends Context.Service<
  Post,
  {
    /** The hosts that may be sent to and read from. */
    readonly sendTo: readonly string[]
    /**
     * Sends one request. `wrong` looks for a problem in the answer of a service that says 200 to everything. It gives
     * nothing if the server stopped before there was an answer.
     */
    readonly send: (request: Request, wrong?: (answer: Json) => string | undefined) => Effect.Effect<Answer | undefined>
    readonly read: (url: string, headers: Headers) => Effect.Effect<string, Refused>
    readonly isStopping: Effect.Effect<boolean>
  }
>()('tables/Post') {
  static readonly layer = (sendTo: readonly string[]) =>
    Layer.effect(
      Post,
      Effect.gen(function* () {
        const stop = Latch.makeUnsafe(false)
        let isStopping = false
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() => {
            isStopping = true
            return stop.open
          }),
        )
        const untilStop = <A>(work: Effect.Effect<A>): Effect.Effect<A | undefined> =>
          Effect.suspend(() =>
            isStopping ? Effect.as(Effect.void, undefined) : Effect.raceFirst(work, Effect.as(stop.await, undefined)),
          )
        const ask = (url: string, init: RequestInit) =>
          Effect.tryPromise({
            try: (signal) => fetch(url, { ...init, redirect: 'manual', signal }),
            catch: () => new NoAnswer(),
          })

        return Post.of({
          sendTo,
          isStopping: Effect.sync(() => isStopping),
          send: ({ method, url, headers, body }, wrong) =>
            Effect.suspend((): Effect.Effect<Answer | undefined> => {
              const { host } = new URL(url)
              if (!sendTo.includes(host)) return Effect.succeed({ problem: notAllowed(host) })
              const asked = Effect.gen(function* (): Effect.gen.Return<Answer, NoAnswer> {
                const response = yield* ask(url, { method, headers, ...(body === undefined ? {} : { body }) })
                if (response.ok && wrong !== undefined) {
                  const problem = wrong(jsonIn(yield* startOf(response)))
                  return problem === undefined ? {} : { problem: `${host}: ${problem.slice(0, 200)}` }
                }
                yield* letGo(response)
                return answerOf(host, response.status)
              })
              return asked.pipe(
                Effect.timeoutOrElse({ duration: longestSend, orElse: () => new NoAnswer() }),
                Effect.catchCause(() => Effect.succeed(noAnswer(host))),
                untilStop,
              )
            }),
          read: (url, headers) =>
            Effect.suspend(() => {
              const { host } = new URL(url),
                nobody = refusal('not_there', `${host} did not answer`)
              if (!sendTo.includes(host))
                return refuse(
                  'not_allowed',
                  `This server does not read from ${host}. Its owner can allow that with SEND_TO`,
                )
              const asked = Effect.gen(function* (): Effect.gen.Return<string | Refusal, NoAnswer> {
                const response = yield* ask(url, { headers }),
                  { status } = response
                if (!response.ok) {
                  yield* letGo(response)
                  return refusal(
                    'not_there',
                    status >= 300 && status < 400
                      ? `${host} wants this read from somewhere else, which is not done`
                      : `${host} answered ${status}`,
                  )
                }
                const parts: Uint8Array[] = []
                let size = 0
                yield* Stream.runForEachWhile(partsOf(response), (part) =>
                  Effect.sync(() => {
                    size += part.length
                    parts.push(part)
                    return size <= mostToRead
                  }),
                )
                return size > mostToRead
                  ? refusal('too_large', `${host} sent more than ${sizeText(mostToRead)}`)
                  : new TextDecoder().decode(Buffer.concat(parts))
              })
              return asked.pipe(
                Effect.timeoutOrElse({ duration: longestRead, orElse: () => new NoAnswer() }),
                Effect.catchCause(() => Effect.succeed(nobody)),
                untilStop,
                Effect.flatMap((read) => orRefuse(read ?? nobody)),
              )
            }),
        })
      }),
    )
}
