/** Only while the edges move. */
import type { Promised } from './live.ts'
import type { AiFields as Service } from './services/ai.ts'

export { isQuiet } from './rules/quiet.ts'
export type AiFields = Promised<Service['Service']>
