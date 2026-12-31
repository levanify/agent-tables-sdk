/** What a script may take, and what goes to the thread that runs it. */
import type { Script } from '@agent-tables/engine'

/** By the clock, in milliseconds. */
export const mostTime = 1_000
/** What the thread gets. The input is JSON. */
export interface ScriptAsked {
  readonly code: string
  readonly input: string
}
export const keyOf = ({ code, input }: Script): string => JSON.stringify([code, input])
