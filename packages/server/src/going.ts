/** What goes on beside the requests, and the requests themselves, so that closing can wait for them. */
export class Going {
  readonly #all = new Set<Promise<unknown>>()
  /** Nobody waits for this, so what goes wrong is said here. */
  start(what: string, work: Promise<unknown>): void {
    void this.watch(work).catch((error: unknown) => console.error(`${what} failed:`, error))
  }
  watch<T>(work: Promise<T>): Promise<T> {
    this.#all.add(work)
    const over = () => void this.#all.delete(work)
    work.then(over, over)
    return work
  }
  /** Waits until all of it is over, but no longer than this. */
  async over(milliseconds: number): Promise<void> {
    const until = Date.now() + milliseconds
    while (this.#all.size > 0 && Date.now() < until) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<void>((done) => {
        timer = setTimeout(done, until - Date.now())
      })
      await Promise.race([Promise.allSettled(this.#all), late])
      clearTimeout(timer)
    }
  }
}
