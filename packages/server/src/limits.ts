import type { Clock } from './clock.ts'

const mostKept = 20_000
/** Counts what somebody does within a while. Only in memory: a restart forgets it. */
export class Limits {
  readonly #clock: Clock
  readonly #lasts: number
  readonly #counts = new Map<string, { count: number; readonly until: number }>()
  constructor(clock: Clock, lasts: number) {
    this.#clock = clock
    this.#lasts = lasts
  }
  /** Counts and says whether it is still within `most`. */
  take(what: string, most: number, amount = 1): boolean {
    const now = this.#clock.now()
    let one = this.#counts.get(what)
    if (one === undefined || one.until <= now) {
      this.#counts.delete(what)
      one = { count: 0, until: now + this.#lasts }
      this.#counts.set(what, one)
      // The oldest are first, and those are the ones that have ended.
      for (const [key, { until }] of this.#counts) {
        if (until > now && this.#counts.size <= mostKept) break
        this.#counts.delete(key)
      }
    }
    one.count += amount
    return one.count <= most
  }
  /** Takes one back that turned out not to count. */
  giveBack(what: string): void {
    const one = this.#counts.get(what)
    if (one !== undefined) one.count--
  }
}
