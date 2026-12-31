import { Effect, References } from 'effect'
import type { Ai } from './rules/asks.ts'
import { askClaude, type ClaudeSettings } from './services/claude.ts'

export { type ClaudeSettings, usualModel } from './services/claude.ts'

/** Asks Claude, for whoever runs a server or asks by themselves. */
export function claude(settings: ClaudeSettings): Ai {
  const ask = askClaude(settings)
  return (asked) => Effect.runPromise(Effect.provideService(ask(asked), References.LogToStderr, true))
}
