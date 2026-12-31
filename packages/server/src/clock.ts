/** The time, and a way to be woken later. Tests bring one of their own. */
export interface Clock {
  readonly now: () => number
  /** It can be set, and it goes on while the machine sleeps, so who waits looks at it at least this often. */
  readonly lookEvery: number
  /** Gives a function that calls it off. */
  readonly after: (milliseconds: number, wake: () => Promise<void>) => () => void
}
export const realClock: Clock = {
  now: Date.now,
  lookEvery: 60_000,
  after: (milliseconds, wake) => {
    const timer = setTimeout(() => {
      wake().catch((error: unknown) => console.error('Something that was due failed:', error))
    }, milliseconds)
    // Waiting for a schedule does not keep the server from stopping.
    timer.unref()
    return () => clearTimeout(timer)
  },
}
