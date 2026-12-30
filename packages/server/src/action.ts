import { type Refusal, refuse } from '@agent-tables/engine'
import { z } from 'zod'
import type { Parts } from './http.ts'
import type { ForKit } from './kit.ts'
import { type Actor, mayOnlyRead } from './people.ts'
import { printOf } from './tokens.ts'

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
const sorted = (_: string, value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value
/**
 * Agents give their changes simple IDs, such as undo-1, and another chat of the same person has used them already. So a
 * change is known by its ID together with what was asked. An edit may come again on top of a newer revision.
 */
function ownId<Asked extends object>(name: string, asked: Asked): Asked {
  const wish = 'edits' in asked ? { ...asked, revision: undefined } : asked
  return { ...asked, changeId: printOf(JSON.stringify([name, wish], sorted)) }
}
export const fingerprint = (input: object) => printOf(JSON.stringify(input, sorted))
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
      return run(parts, actor, 'changeId' in asked && asked.changeId !== undefined ? ownId(about.name, asked) : asked)
    },
  }
}
