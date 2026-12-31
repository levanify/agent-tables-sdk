import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, test, vi } from 'vitest'
import { claude } from './index.ts'
import { closing } from './test-server.ts'

describe('Claude', () => {
  /** Stands in for the service. */
  async function service(status: number, body: object, headers: Record<string, string> = {}) {
    const calls: { path: string | undefined; sent: Record<string, unknown>; headers: object }[] = []
    const server = createServer(async (request, response) => {
      let text = ''
      for await (const part of request) text += String(part)
      calls.push({ path: request.url, sent: JSON.parse(text), headers: request.headers })
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body))
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    closing.push(() => server.close())
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      ask = claude({ key: 'test-key', url })
    const shape = {
      type: 'object',
      properties: { value: { type: 'string' } },
      required: ['value'],
      additionalProperties: false,
    }
    return {
      calls,
      ask,
      answer: () => ask({ system: 'Rules', prompt: 'Question', shape, signal: new AbortController().signal }),
    }
  }
  const message = (stop_reason: string, text = '') => ({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'text', text },
    ],
    stop_reason,
    usage: { input_tokens: 1, output_tokens: 1 },
  })
  const failing = (type: string) => ({ type: 'error', error: { type, message: 'No' } })
  test('asks once, for JSON of the given shape and without tools', async () => {
    const { calls, answer } = await service(200, message('end_turn', '{"value":"Drips"}'))
    expect(await answer()).toEqual({ json: { value: 'Drips' } })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      path: '/v1/messages',
      sent: {
        model: 'claude-haiku-5-5',
        system: 'Rules',
        messages: [{ role: 'user', content: 'Question' }],
        output_config: { format: { type: 'json_schema', schema: { required: ['value'] } } },
      },
    })
    expect(calls[0]?.sent).not.toHaveProperty('tools')
    expect(JSON.stringify(calls[0]?.headers)).toContain('test-key')
  })
  test('says what went wrong, and whether to try again', async () => {
    const problem = async (...asked: Parameters<typeof service>) => {
      const { calls, answer } = await service(...asked)
      const got = await answer()
      expect(calls).toHaveLength(1)
      return got
    }
    expect(await problem(200, message('refusal'))).toEqual({ problem: 'AI declined to answer this' })
    expect(await problem(200, message('max_tokens', '{"value":"Dr'))).toEqual({
      problem: 'The answer of AI was too long',
    })
    expect(await problem(200, message('schema_enforcement_failed'))).toMatchObject({ tryAgain: true })
    // A gateway that answers with something else is asked again.
    expect(await problem(200, {})).toEqual({ problem: 'AI gave no complete answer', tryAgain: true })
    expect(await problem(429, failing('rate_limit_error'), { 'Retry-After': '30' })).toMatchObject({
      tryAgain: true,
      rest: 30_000,
    })
    expect(await problem(529, failing('overloaded_error'))).toMatchObject({ tryAgain: true })
    expect(await problem(500, failing('api_error'))).toMatchObject({ tryAgain: true })
  })
  test('reads the question before it gives its promise, and says a wrong key in one plain line', async () => {
    const heard = vi.spyOn(console, 'error').mockReturnValue()
    closing.push(() => heard.mockRestore())
    const { ask, calls } = await service(401, failing('authentication_error')),
      asked = { system: 'Rules', prompt: 'Question', shape: {}, signal: new AbortController().signal },
      answer = ask(asked)
    asked.prompt = 'Something else'
    expect(await answer).toEqual({ problem: 'The AI service does not accept the key of this server' })
    expect(calls[0]?.sent).toMatchObject({ messages: [{ content: 'Question' }] })
    expect(heard.mock.calls.map(([first]) => first)).toEqual(['The AI service answered 401:'])
    await expect(ask(JSON.parse('null'))).rejects.toThrow(TypeError)
  })
})
