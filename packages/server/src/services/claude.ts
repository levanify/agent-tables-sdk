import Anthropic from '@anthropic-ai/sdk'
import { Effect, Result, Schema } from 'effect'
import type { Answer, Ask } from '../rules/asks.ts'

export interface ClaudeSettings {
  readonly key: string
  readonly model?: string | undefined
  /** Another address that takes the same requests, such as a gateway. */
  readonly url?: string | undefined
}
export const usualModel = 'claude-haiku-5-5'
/** Thinking counts as well, so this is far more than an answer needs. */
const mostTokens = 16_000

class NotAnswered extends Schema.TaggedError<NotAnswered, { readonly brand: unique symbol }>()('NotAnswered', {
  cause: Schema.Defect(),
}) {}
const readJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown))

/** Asks Claude. Nothing is tried again here, because the questions wait in the database for that. */
export function askClaude({ key, model = usualModel, url }: ClaudeSettings): (ask: Ask) => Effect.Effect<Answer> {
  const client = new Anthropic({
    apiKey: key,
    authToken: null,
    maxRetries: 0,
    timeout: 120_000,
    ...(url === undefined ? {} : { baseURL: url }),
  })
  return ({ system, prompt, shape, signal }) =>
    Effect.tryPromise({
      try: () =>
        client.messages.create(
          {
            model,
            max_tokens: mostTokens,
            system,
            messages: [{ role: 'user', content: prompt }],
            output_config: { effort: 'low', format: { type: 'json_schema', schema: shape } },
          },
          { signal },
        ),
      catch: (cause) => new NotAnswered({ cause }),
    }).pipe(
      Effect.map(answerIn),
      Effect.catchTag(
        'NotAnswered',
        ({ cause }): Effect.Effect<Answer> =>
          signal.aborted ? Effect.succeed({ problem: 'The server stopped', tryAgain: true }) : problemOf(cause, model),
      ),
    )
}
function answerIn({ stop_reason, content }: Anthropic.Message): Answer {
  if (stop_reason === 'refusal') return { problem: 'AI declined to answer this' }
  if (stop_reason === 'max_tokens') return { problem: 'The answer of AI was too long' }
  const incomplete: Answer = { problem: 'AI gave no complete answer', tryAgain: true }
  // What a gateway gives need not be a message at all, and then there is no content either.
  if (stop_reason !== 'end_turn') return incomplete
  const text = content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).at(-1)
  return Result.match(readJson(text ?? ''), { onSuccess: (json) => ({ json }), onFailure: () => incomplete })
}
const problemOf: (error: unknown, model: string) => Effect.Effect<Answer> = Effect.fnUntraced(function* (
  error: unknown,
  model: string,
): Effect.fn.Return<Answer> {
  if (error instanceof Anthropic.RateLimitError) {
    const seconds = Number(error.headers?.get('retry-after'))
    return { problem: 'The AI service takes no more questions for now', tryAgain: true, rest: (seconds || 10) * 1_000 }
  }
  if (error instanceof Anthropic.APIConnectionError) return { problem: 'The AI service did not answer', tryAgain: true }
  // An answer that is no JSON at all, though the service said it was one.
  if (error instanceof SyntaxError) return { problem: 'AI gave no complete answer', tryAgain: true }
  if (!(error instanceof Anthropic.APIError)) return yield* Effect.die(error)
  const status = Number(error.status)
  if (status >= 500 || status === 408 || status === 409)
    return { problem: 'The AI service has trouble', tryAgain: true }
  // Whoever runs the server has to see to the rest, so the reason goes to them.
  yield* Effect.logError(`The AI service answered ${status}:`, error.message)
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)
    return { problem: 'The AI service does not accept the key of this server' }
  if (error instanceof Anthropic.NotFoundError) return { problem: `The AI service has no model called ${model}` }
  return {
    problem: status === 402 ? 'The AI account of this server has no credit' : `The AI service answered ${status}`,
  }
})
