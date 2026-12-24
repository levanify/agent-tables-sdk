import Anthropic from '@anthropic-ai/sdk'
import type { Ai, Answer } from './asks.ts'

export interface ClaudeSettings {
  readonly key: string
  readonly model?: string | undefined
  /** Another address that takes the same requests, such as a gateway. */
  readonly url?: string | undefined
}
export const usualModel = 'claude-haiku-5-5'
/** Thinking counts as well, so this is far more than an answer needs. */
const mostTokens = 16_000

/** Asks Claude. Nothing is tried again here, because the questions wait in the database for that. */
export function claude({ key, model = usualModel, url }: ClaudeSettings): Ai {
  const client = new Anthropic({
    apiKey: key,
    authToken: null,
    maxRetries: 0,
    timeout: 120_000,
    ...(url === undefined ? {} : { baseURL: url }),
  })
  return async ({ system, prompt, shape, signal }) => {
    try {
      const { stop_reason, content } = await client.messages.create(
        {
          model,
          max_tokens: mostTokens,
          system,
          messages: [{ role: 'user', content: prompt }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: shape } },
        },
        { signal },
      )
      if (stop_reason === 'refusal') return { problem: 'AI declined to answer this' }
      if (stop_reason === 'max_tokens') return { problem: 'The answer of AI was too long' }
      if (stop_reason !== 'end_turn') return { problem: 'AI gave no complete answer', tryAgain: true }
      const text = content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).at(-1)
      return { json: JSON.parse(text ?? '') }
    } catch (error) {
      if (signal.aborted) return { problem: 'The server stopped', tryAgain: true }
      return problemOf(error, model)
    }
  }
}
function problemOf(error: unknown, model: string): Answer {
  if (error instanceof SyntaxError) return { problem: 'AI gave no complete answer', tryAgain: true }
  if (error instanceof Anthropic.RateLimitError) {
    const seconds = Number(error.headers?.get('retry-after'))
    return { problem: 'The AI service takes no more questions for now', tryAgain: true, rest: (seconds || 10) * 1_000 }
  }
  if (error instanceof Anthropic.APIConnectionError) return { problem: 'The AI service did not answer', tryAgain: true }
  if (!(error instanceof Anthropic.APIError)) throw error
  const status = Number(error.status)
  if (status >= 500 || status === 408 || status === 409)
    return { problem: 'The AI service has trouble', tryAgain: true }
  // Whoever runs the server has to see to the rest, so the reason goes to them.
  console.error(`The AI service answered ${status}:`, error.message)
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)
    return { problem: 'The AI service does not accept the key of this server' }
  if (error instanceof Anthropic.NotFoundError) return { problem: `The AI service has no model called ${model}` }
  return {
    problem: status === 402 ? 'The AI account of this server has no credit' : `The AI service answered ${status}`,
  }
}
