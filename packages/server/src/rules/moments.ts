/** Moments as text, the way the database and every answer have them. */
import { DateTime } from 'effect'

/** Such as 2026-12-31T08:30:00.000Z. */
export const momentOf = (milliseconds: number): string => DateTime.formatIso(DateTime.makeUnsafe(milliseconds))
