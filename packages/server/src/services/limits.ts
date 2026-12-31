const mostKept = 20_000
/**
 * Counts what somebody does within a while, in milliseconds. Only in memory: a restart forgets it. The time is given,
 * so that nothing waits between two counts and those who come at the same time all count.
 */
export class Limits {
  readonly #lasts: number
  readonly #counts = new Map<string, { count: number; readonly until: number }>()
  constructor(lasts: number) {
    this.#lasts = lasts
  }
  /** Counts and says whether it is still within `most`. */
  take(now: number, what: string, most: number, amount = 1): boolean {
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
