import type { Clock } from './clock.ts'

/** Counts how often something is tried in a stretch of time. */
export class Tries {
  readonly #clock: Clock
  readonly #most: number
  readonly #during: number
  readonly #counts = new Map<string, { count: number; until: number }>()
  constructor(clock: Clock, most: number, during: number) {
    this.#clock = clock
    this.#most = most
    this.#during = during
  }
  /** Counts first, so that tries sent at the same time all count. */
  tooOften(what: string): boolean {
    const now = this.#clock.now()
    if (this.#counts.size > 10_000)
      for (const [key, { until }] of this.#counts) if (until < now) this.#counts.delete(key)
    const before = this.#counts.get(what),
      tries = before === undefined || before.until < now ? { count: 0, until: now + this.#during } : before
    tries.count++
    this.#counts.set(what, tries)
    return tries.count > this.#most
  }
  /** Takes one back that was fine. The others still count, so somebody who gets it right does not help a guesser. */
  wasFine(what: string): void {
    const tries = this.#counts.get(what)
    if (tries !== undefined) tries.count--
  }
}
