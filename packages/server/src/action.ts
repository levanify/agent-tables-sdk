import type { Done } from '@agent-access/client'
import type { KitTool } from '@agent-kit/product'
import { isRefusal, type Refusal, refuse } from '@agent-tables/engine'
import { z } from 'zod'
import type { Parts } from './http.ts'
import { type Agent, mayOnlyRead } from './people.ts'
import { printOf } from './tokens.ts'

export type Result = object | Refusal
/** What Agent Kit needs to know beyond the rest of an action. */
export type ForKit = Pick<KitTool, 'reference' | 'actionVersion'> & {
  /** On the action that lists what somebody worked on last. It names the input that takes words to look for. */
  readonly home?: string
}
/** One thing an agent can do. The MCP tools, the HTTP API and its description are all made from these. */
export interface Action<Name extends string = string> {
  readonly name: Name
  readonly says: string
  readonly reads: boolean
  readonly method: 'GET' | 'POST'
  /** Under /v1. A part such as :base is taken from the input. */
  readonly path: string
  /** Agent Kit offers it too. */
  readonly kit?: ForKit
  /** Its result `opens` the panel beside a chat, or `only` that panel calls it and no agent. */
  readonly panel?: 'opens' | 'only'
  readonly input: z.ZodObject
  /** Checks the input first. `perform` calls it. */
  readonly run: (parts: Parts, agent: Agent, given: unknown) => Result | Promise<Result>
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
export function action<const Name extends string, Shape extends z.ZodRawShape>(
  about: Omit<Action<Name>, 'input' | 'run'>,
  shape: Shape,
  run: (parts: Parts, agent: Agent, input: z.output<z.ZodObject<Shape, z.core.$strict>>) => Result | Promise<Result>,
): Action<Name> {
  const input = z.strictObject(shape)
  return {
    ...about,
    input,
    run: async (parts, agent, given) => {
      const read = input.safeParse(given)
      if (!read.success) return refuse('invalid', z.prettifyError(read.error))
      const asked = read.data,
        // An import that only says what it would do changes nothing.
        isLook = about.reads || ('preview' in asked && asked.preview === true)
      if (!isLook && !agent.mayEdit) return refuse('not_allowed', mayOnlyRead)
      if ('base' in asked && typeof asked.base === 'string') await parts.crowd.load(asked.base)
      return run(parts, agent, 'changeId' in asked && asked.changeId !== undefined ? ownId(about.name, asked) : asked)
    },
  }
}

const baseId = /^a_[0-9a-f]{24}$/
/** What a call was about. Whatever is not the ID of a base can be something that somebody wrote. */
function baseIn(...said: readonly unknown[]): string | undefined {
  for (const one of said)
    if (
      typeof one === 'object' &&
      one !== null &&
      'base' in one &&
      typeof one.base === 'string' &&
      baseId.test(one.base)
    )
      return one.base
  return undefined
}
/**
 * The one way to run an action. Agent Access hears of each call, however it came in and however it ended. Only a panel
 * that looks for news is not an agent that did something.
 */
export async function perform(
  parts: Parts,
  agent: Agent,
  { name, run, reads, panel }: Action,
  given: unknown,
  trace: string | null,
): Promise<Result> {
  const began = performance.now()
  const report = (outcome: Done['outcome'], result?: Result) => {
    if (reads && panel === 'only') return
    parts.people.record(agent.identity, {
      ...{ action: name, outcome, trace, item: baseIn(given, result) },
      ms: performance.now() - began,
    })
  }
  try {
    const result = await run(parts, agent, given)
    report(isRefusal(result) ? 'refused' : 'ok', result)
    return result
  } catch (error) {
    report('failed')
    throw error
  }
}
