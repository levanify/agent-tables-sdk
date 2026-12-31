import { traceOf } from '@agent-access/client'
import { isRefusal } from '@agent-tables/engine'
import { inputJsonSchema, loosely } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { Hono } from 'hono'
import manifest from '../package.json' with { type: 'json' }
import { type Action, perform } from './action.ts'
import { actions } from './actions.ts'
import { checked } from './answers.ts'
import type { Env, Parts } from './http.ts'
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
  'operationKey',
])

/** The same actions as the MCP tools, for programs. Every request says which agent it is and never brings a cookie. */
export function apiFor(parts: Parts): Hono<Env> {
  const api = new Hono<Env>()
  api.get('/openapi.json', (c) => c.json(describeApi(parts.origin)))
  for (const action of actions) {
    const { method, path } = action
    api.on(method, path, async (c) => {
      const query = Object.entries(c.req.query()).map(([name, text]) => [
        name,
        textFields.has(name) ? text : valueIn(text ?? ''),
      ])
      const given =
        method === 'GET'
          ? Object.fromEntries(query)
          : checked(loosely(Schema.Record(Schema.String, Schema.Unknown))(await c.req.json()))
      const asked = { ...given, ...c.req.param() },
        result = await perform(parts, c.get('agent'), action, asked, traceOf(c.req.raw))
      return isRefusal(result)
        ? c.json({ refused: result.refused, message: result.message }, statusOf(result))
        : c.json(result)
    })
  }
  api.all('*', (c) => c.json({ refused: 'not_there', message: 'There is nothing here. See /v1/openapi.json' }, 404))
  return api
}

interface Printed {
  readonly properties?: Readonly<Record<string, unknown>>
  readonly required?: readonly string[]
}
function operation({ name, says, method, path, input }: Action) {
  const schema: Printed = inputJsonSchema(input),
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
      version: manifest.version,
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
