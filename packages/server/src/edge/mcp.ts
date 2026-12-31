/** The address for agents. The product answers every message, and says what is wrong with one in the words of its clients. */
import { mcpRoute, type Route } from '@agent-kit/product/effect'
import { explain, loosely } from '@agent-tables/engine/schema'
import { Effect, Result, Schema } from 'effect'
import { Sent } from './answers.ts'
import { Entrance } from './doors.ts'
import { panel } from './panel.ts'
import { tables } from './programs.ts'

const message = Schema.Struct({
  jsonrpc: Schema.Literal('2.0'),
  id: Schema.Union([Schema.String, Schema.Number]),
  method: Schema.Literals(['tools/call', 'resources/read']),
  params: Schema.optional(Schema.Unknown),
})
const read = Schema.decodeUnknownResult(Schema.fromJsonString(message))
const paramsOf = {
  'tools/call': Schema.Struct({
    name: Schema.String,
    arguments: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
  'resources/read': Schema.Struct({ uri: Schema.String }),
}
/** The version whose requests say by themselves what a client can. It has texts of its own. */
const isNewest = (params: unknown) =>
  JSON.stringify(params ?? {}).includes('"io.modelcontextprotocol/protocolVersion"')

interface Wrong {
  readonly message: string
  readonly data?: object
}
function wrongIn({ method, params }: typeof message.Type): Wrong | undefined {
  const fits = loosely<{ readonly name?: string; readonly uri?: string }>(paramsOf[method])(params)
  if (Result.isFailure(fits)) {
    const problems = explain(fits.failure).map(({ path, message }) => ({
      expected: /expected (\w+)/.exec(message)?.[1],
      code: 'invalid_type',
      path: ['params', ...path],
      message,
    }))
    return { message: `Invalid ${method} request: ${JSON.stringify(problems, null, 2)}` }
  }
  const { name, uri } = fits.success
  if (name !== undefined && tables.actions.every((action) => action.name !== name))
    return { message: `Tool ${name} not found` }
  if (uri !== undefined && uri !== panel.resource.uri) return { message: `Resource not found: ${uri}`, data: { uri } }
  return undefined
}

const { handler, ...route } = mcpRoute(tables, { path: '/mcp', by: () => Entrance })
export const mcp: Route<Effect.Services<ReturnType<typeof handler>> | Sent> = {
  ...route,
  handler: Effect.fnUntraced(function* (ask) {
    const { text } = yield* Sent,
      asked = read(text),
      wrong = Result.isSuccess(asked) && !isNewest(asked.success.params) ? wrongIn(asked.success) : undefined
    if (wrong === undefined || Result.isFailure(asked)) return yield* handler({ ...ask, text: Effect.succeed(text) })
    // Without its params it is refused too, unless something about the request is wrong already.
    const without = JSON.stringify({ ...asked.success, params: {} }),
      refused = yield* handler({ ...ask, text: Effect.succeed(without) })
    return refused.status === 200
      ? Response.json({ jsonrpc: '2.0', id: asked.success.id, error: { code: -32602, ...wrong } })
      : refused
  }),
}
