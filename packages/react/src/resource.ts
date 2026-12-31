import { Effect, Fiber, Schedule } from 'effect'
import { useState, useSyncExternalStore } from 'react'
import { say, sayHeard } from './words/say.ts'

interface Answer<T> {
  readonly value?: T
  readonly error?: string
}
/** Something the page reads from the server. Everybody who shows it sees the newest answer. */
export class Resource<T> {
  readonly #load: () => Promise<T>
  readonly #listeners = new Set<() => void>()
  #now: Answer<T> = {}
  #turn = 0
  #again: Fiber.Fiber<unknown> | undefined
  readonly #every: number | undefined
  /** With `every`, it also reads again after so many milliseconds, for as long as somebody shows it. */
  constructor(load: () => Promise<T>, every?: number) {
    this.#load = load
    this.#every = every
  }
  readonly read = () => this.#now
  readonly subscribe = (listener: () => void): (() => void) => {
    const isFirst = this.#listeners.size === 0
    this.#listeners.add(listener)
    const read = Effect.sync(() => void this.refresh())
    if (isFirst)
      this.#again = Effect.runFork(this.#every === undefined ? read : Effect.repeat(read, Schedule.fixed(this.#every)))
    return () => {
      this.#listeners.delete(listener)
      if (this.#listeners.size === 0 && this.#again !== undefined) Effect.runFork(Fiber.interrupt(this.#again))
    }
  }
  readonly refresh = (): Promise<void> => {
    const turn = ++this.#turn
    return Effect.runPromise(
      tried(this.#load).pipe(
        Effect.match({
          onSuccess: (value): Answer<T> => ({ value }),
          onFailure: (error): Answer<T> => ({ ...this.#now, error }),
        }),
        Effect.andThen((next) =>
          Effect.sync(() => {
            // Only the answer to the last question counts.
            if (turn !== this.#turn) return
            this.#now = next
            for (const listener of this.#listeners) listener()
          }),
        ),
      ),
    )
  }
}
/** What a promise gives, or the reason for people why it gives nothing. */
export const tried = <T>(work: () => Promise<T>): Effect.Effect<T, string> =>
  Effect.tryPromise({ try: work, catch: messageOf })
/** Does something that goes on even if nobody waits for it any more, and tells how it went. */
export function attempt<T>(
  work: () => Promise<T>,
  done: (value: T) => void,
  failed: (why: string) => void = () => undefined,
): void {
  Effect.runFork(Effect.match(tried(work), { onSuccess: done, onFailure: failed }))
}
export const useResource = <T>(resource: Resource<T>) =>
  useSyncExternalStore(resource.subscribe, resource.read, resource.read)
export const messageOf = (error: unknown): string =>
  error instanceof Error ? sayHeard(error.message) : say('Something went wrong')
/** Reads again and again while somebody shows it. */
export const polled = <T>(load: () => Promise<T>, every: number): Resource<T> => new Resource(load, every)
/** Runs one action at a time and keeps what went wrong. */
export function useAction() {
  const [state, setState] = useState<{ readonly busy: boolean; readonly error?: string }>({ busy: false })
  const run = (work: () => Promise<unknown>): Promise<void> => {
    if (state.busy) return Promise.resolve()
    setState({ busy: true })
    return Effect.runPromise(
      Effect.match(tried(work), {
        onSuccess: () => setState({ busy: false }),
        onFailure: (error) => setState({ busy: false, error }),
      }),
    )
  }
  return { ...state, run }
}
/** A long list that is read a part at a time. Reading it again reads as many parts as are shown. */
export function paged<Item>(
  load: (after: number | undefined) => Promise<{ readonly items: readonly Item[]; readonly next?: number | undefined }>,
) {
  let parts = 1
  const all = new Resource(async () => {
    const items: Item[] = []
    let next: number | undefined
    for (let part = 0; part < parts; part++) {
      const got = await load(next)
      items.push(...got.items)
      next = got.next
      if (next === undefined) break
    }
    return { items, hasMore: next !== undefined }
  })
  const more = (): Promise<void> => {
    parts++
    return all.refresh()
  }
  return { all, more }
}
