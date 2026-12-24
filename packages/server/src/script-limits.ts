/** What a script may take by the clock, in milliseconds. */
export const mostTime = 1_000
/** What the worker gets. The input is JSON. */
export interface ScriptAsked {
  readonly code: string
  readonly input: string
}
