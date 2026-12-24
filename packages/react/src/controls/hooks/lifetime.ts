export type Stop = () => void
interface Speaks<Names> {
  readonly addEventListener: <Name extends keyof Names & string>(
    name: Name,
    go: (event: Names[Name]) => void,
    how?: AddEventListenerOptions,
  ) => void
  readonly removeEventListener: <Name extends keyof Names & string>(
    name: Name,
    go: (event: Names[Name]) => void,
  ) => void
}

export class Lifetime {
  readonly #stops = new Set<Stop>()
  #open = true
  get open(): boolean {
    return this.#open
  }
  readonly until = (stop: Stop): Stop => {
    const once = (): void => {
      if (this.#stops.delete(once)) stop()
    }
    if (this.#open) this.#stops.add(once)
    else stop()
    return once
  }
  readonly after = (milliseconds: number, go: () => void): Stop => {
    if (!this.#open) return () => undefined
    const timer = setTimeout(() => {
        stop()
        go()
      }, milliseconds),
      stop = this.until(() => {
        clearTimeout(timer)
      })
    return stop
  }
  readonly every = (milliseconds: number, go: () => void): Stop => {
    if (!this.#open) return () => undefined
    const timer = setInterval(go, milliseconds)
    return this.until(() => {
      clearInterval(timer)
    })
  }
  readonly frame = (go: (time: number) => void): Stop => {
    if (!this.#open) return () => undefined
    const asked = requestAnimationFrame((time) => {
        stop()
        go(time)
      }),
      stop = this.until(() => {
        cancelAnimationFrame(asked)
      })
    return stop
  }
  readonly idle = (page: Document, go: (deadline: IdleDeadline) => void): Stop => {
    const host = page.defaultView
    if (
      !this.#open ||
      page.visibilityState !== 'visible' ||
      typeof host?.requestIdleCallback !== 'function' ||
      typeof host.cancelIdleCallback !== 'function'
    )
      return () => undefined
    const asked = host.requestIdleCallback((deadline) => {
      stop()
      if (this.#open && page.visibilityState === 'visible' && !deadline.didTimeout) go(deadline)
    })
    const stop = this.until(() => {
      host.cancelIdleCallback(asked)
    })
    return stop
  }
  readonly listen = <Names, Name extends keyof Names & string>(
    to: Speaks<Names>,
    name: Name,
    go: (event: Names[Name]) => void,
    how?: AddEventListenerOptions,
  ): Stop => {
    if (!this.#open) return () => undefined
    to.addEventListener(name, go, how)
    return this.until(() => {
      to.removeEventListener(name, go)
    })
  }
  readonly follow = (subscribe: (go: () => void) => Stop, go: () => void): Stop =>
    this.#open ? this.until(subscribe(go)) : () => undefined
  readonly close = (): void => {
    this.#open = false
    for (const stop of this.#stops) stop()
  }
}
