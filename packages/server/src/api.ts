import { isRefusal } from '@agent-tables/engine'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Action } from './action.ts'
import { actions } from './actions.ts'
import type { Parts } from './http.ts'
import { statusOf } from './refusals.ts'

/** Text stays text. Anything else in a query is JSON, such as filter={"rules":[{"field":"Stage","test":"is","value":"Lead"}]}. */
function valueIn(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
const textFields = new Set([
  'base',
  'table',
  'view',
  'search',
  'by',
  'change',
  'workflow',
  'record',
  'field',
  'find',
  'replace',
  'link',
])

/** The same actions as the MCP tools, for programs. Every request brings a key and never a cookie. */
export function apiFor(parts: Parts): Hono {
  const api = new Hono()
  api.get('/openapi.json', (c) => c.json(describeApi(parts.origin)))
  for (const { method, path, input, run } of actions)
    api.on(method, path, async (c) => {
      const key = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1],
        actor = key === undefined ? undefined : parts.people.byKey(key)
      if (actor === undefined)
        return c.json(
          { refused: 'signed_out', message: 'Send a key from the Agents page: Authorization: Bearer atb_...' },
          401,
        )
      const query = Object.entries(c.req.query()).map(([name, text]) => [
        name,
        textFields.has(name) ? text : valueIn(text ?? ''),
      ])
      const given =
        method === 'GET' ? Object.fromEntries(query) : z.record(z.string(), z.unknown()).parse(await c.req.json())
      const asked = input.safeParse({ ...given, ...c.req.param() })
      if (!asked.success) return c.json({ refused: 'invalid', message: z.prettifyError(asked.error) }, 400)
      const result = await run(parts, actor, asked.data)
      return isRefusal(result)
        ? c.json({ refused: result.refused, message: result.message }, statusOf(result))
        : c.json(result)
    })
  api.all('*', (c) => c.json({ refused: 'not_there', message: 'There is nothing here. See /v1/openapi.json' }, 404))
  return api
}

function operation({ name, says, method, path, input }: Action) {
  const schema = z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }),
    fields = Object.entries(schema.properties ?? {}),
    inPath = (field: string) => path.split('/').includes(`:${field}`)
  const isSimple = (field: unknown) =>
    typeof field === 'object' && field !== null && 'type' in field && field.type !== 'object' && field.type !== 'array'
  const parameters = fields
    .filter(([field]) => inPath(field) || method === 'GET')
    .map(([field, shape]) => ({
      name: field,
      in: inPath(field) ? 'path' : 'query',
      required: inPath(field) || (schema.required?.includes(field) ?? false),
      ...(isSimple(shape) ? { schema: shape } : { content: { 'application/json': { schema: shape } } }),
    }))
  const body = Object.fromEntries(fields.filter(([field]) => !inPath(field)))
  const required = schema.required?.filter((field) => !inPath(field)) ?? []
  return {
    operationId: name,
    summary: says,
    parameters,
    ...(method === 'GET'
      ? {}
      : {
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', properties: body, required, additionalProperties: false },
              },
            },
          },
        }),
    responses: {
      200: { description: 'Done', content: { 'application/json': { schema: { type: 'object' } } } },
      default: {
        description: 'Refused, with the reason',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Refusal' } } },
      },
    },
  }
}
export function describeApi(origin: string) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const action of actions) {
    const path = action.path.replaceAll(/:(\w+)/g, '{$1}')
    paths[path] = { ...paths[path], [action.method.toLowerCase()]: operation(action) }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Agent Tables',
      version: '0.3.0',
      description: 'Read and change bases. The MCP server at /mcp does the same.',
    },
    servers: [{ url: `${origin}/v1` }],
    security: [{ key: [] }],
    paths,
    components: {
      securitySchemes: { key: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Refusal: {
          type: 'object',
          properties: { refused: { type: 'string' }, message: { type: 'string' } },
          required: ['refused', 'message'],
        },
      },
    },
  }
}
