import { type Refusal, refuse } from '@agent-tables/engine'
import { z } from 'zod'
import type { Parts } from './http.ts'
import type { ForKit } from './kit.ts'
import { type Actor, mayOnlyRead } from './people.ts'

export type Result = object | Refusal
/** One thing an agent can do. The MCP tools, the HTTP API and its description are all made from these. */
export interface Action {
  readonly name: string
  readonly says: string
  readonly reads: boolean
  readonly method: 'GET' | 'POST'
  /** Under /v1. A part such as :base is taken from the input. */
  readonly path: string
  /** Agent Kit offers it too. */
  readonly kit?: ForKit
  readonly input: z.ZodObject
  readonly run: (parts: Parts, actor: Actor, input: unknown) => Result | Promise<Result>
}
export function action<Shape extends z.ZodRawShape>(
  about: Omit<Action, 'input' | 'run'>,
  shape: Shape,
  run: (parts: Parts, actor: Actor, input: z.output<z.ZodObject<Shape, z.core.$strict>>) => Result | Promise<Result>,
): Action {
  const input = z.strictObject(shape)
  return {
    ...about,
    input,
    run: async (parts, actor, given) => {
      const asked = input.parse(given),
        // An import that only says what it would do changes nothing.
        isLook = about.reads || ('preview' in asked && asked.preview === true)
      if (!isLook && !actor.mayEdit) return refuse('not_allowed', mayOnlyRead)
      if ('base' in asked && typeof asked.base === 'string') await parts.crowd.load(asked.base)
      return run(parts, actor, asked)
    },
  }
}
