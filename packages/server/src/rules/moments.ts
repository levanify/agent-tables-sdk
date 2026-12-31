/** Moments as text, the way the database and every answer have them. */
import { Clock, DateTime, Effect } from 'effect'

/** Such as 2026-12-31T08:30:00.000Z. */
export const momentOf = (milliseconds: number): string => DateTime.formatIso(DateTime.makeUnsafe(milliseconds))
/** This moment. */
export const moment: Effect.Effect<string> = Effect.map(Clock.currentTimeMillis, momentOf)
