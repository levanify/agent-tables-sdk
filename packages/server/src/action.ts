import type { Refusal } from '@agent-tables/engine'
import { z } from 'zod'
import type { Parts } from './http.ts'
import type { Actor } from './people.ts'

export type Result = object | Refusal
/** One thing an agent can do. The MCP tools, the HTTP API and its description are all made from these. */
export interface Action {
  readonly name: string
  readonly says: string
  readonly reads: boolean
  readonly method: 'GET' | 'POST'
  /** Under /v1. A part such as :base is taken from the input. */
  readonly path: string
  readonly input: z.ZodObject
  readonly run: (parts: Parts, actor: Actor, input: unknown) => Result | Promise<Result>
}
export function action<Shape extends z.ZodRawShape>(
  about: Omit<Action, 'input' | 'run'>,
  shape: Shape,
  run: (parts: Parts, actor: Actor, input: z.output<z.ZodObject<Shape, z.core.$strict>>) => Result | Promise<Result>,
): Action {
  const input = z.strictObject(shape)
  return { ...about, input, run: (parts, actor, given) => run(parts, actor, input.parse(given)) }
}
