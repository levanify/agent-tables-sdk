/**
 * The only place in the engine that asks for the time. A formula with NOW() and a filter with "today" need it deep
 * inside of what about 300 places call, so it is not handed through all of them.
 */

/** In milliseconds. */
export const timeNow = (): number => Date.now()
/** Formulas show the time to the minute, so that they are worked out again once a minute at most. */
export const minuteNow = (): number => Math.floor(timeNow() / 60_000) * 60_000
