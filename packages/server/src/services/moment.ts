import { Clock, Effect } from 'effect'
import { momentOf } from '../rules/moments.ts'

/** This moment, as text. */
export const moment: Effect.Effect<string> = Effect.map(Clock.currentTimeMillis, momentOf)
