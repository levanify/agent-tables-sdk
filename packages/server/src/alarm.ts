import type { Clock } from './clock.ts'
import type { Going } from './going.ts'

/** Looks at the clock at least this often, in case it was set or the machine slept. */
const lookEvery = 60_000

/** Looks after what is due, one look at a time, and wakes up for the next. */
export class Alarm {
  readonly #clock: Clock
  readonly #going: Going
  /** Deals with its own errors. */
  readonly #look: () => Promise<void>
  readonly #next: () => Promise<number | undefined>
  readonly #shortestWait: number
  #looking: Promise<void> | undefined
  #isAskedAgain = false
  #isClosed = false
  /** Counts what was planned, so that a plan which took a while to make does not replace a newer one. */
  #plan = 0
  #callOff = (): void => undefined
  /** `next` gives when something is due that is not due yet, or never. */
  constructor(
    { clock, going }: { readonly clock: Clock; readonly going: Going },
    look: () => Promise<void>,
    next: () => Promise<number | undefined>,
    { shortestWait = 0 }: { readonly shortestWait?: number } = {},
  ) {
    this.#clock = clock
    this.#going = going
    this.#look = look
    this.#next = next
    this.#shortestWait = shortestWait
  }
  close(): void {
    this.#isClosed = true
    this.#plan++
    this.#callOff()
  }
  /**
   * Looks now. Whoever asks while it looks gets one more look, which sees what they did. What a look sets off must not
   * wait for it, or the two wait for each other.
   */
  look(): Promise<void> {
    if (this.#isClosed) return Promise.resolve()
    this.#isAskedAgain = true
    this.#looking ??= this.#going.watch(
      this.#lookUntilDone().finally(() => {
        this.#looking = undefined
      }),
    )
    return this.#looking
  }
  async #lookUntilDone(): Promise<void> {
    do {
      this.#isAskedAgain = false
      await this.#look()
      await this.wait()
    } while (this.#isAskedAgain && !this.#isClosed)
  }
  /** After the work at hand, so that who made a change need not wait. */
  soon(): void {
    this.#wakeIn(0, ++this.#plan)
  }
  /** Finds out when to look next. */
  async wait(): Promise<void> {
    if (this.#isClosed) return
    const plan = ++this.#plan
    let next = Infinity
    try {
      next = (await this.#next()) ?? Infinity
    } catch (error) {
      console.error('It is not known what is due next, so that is asked again later:', error)
    }
    this.#wakeIn(Math.max(this.#shortestWait, Math.min(next - this.#clock.now(), lookEvery)), plan)
  }
  #wakeIn(milliseconds: number, plan: number): void {
    if (this.#isClosed || plan !== this.#plan) return
    this.#callOff()
    this.#callOff = this.#clock.after(milliseconds, () => this.look())
  }
}
