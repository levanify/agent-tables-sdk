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
  #timer: ReturnType<typeof setInterval> | undefined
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
    if (isFirst) void this.refresh()
    if (isFirst && this.#every !== undefined) this.#timer = setInterval(() => void this.refresh(), this.#every)
    return () => {
      this.#listeners.delete(listener)
      if (this.#listeners.size === 0) clearInterval(this.#timer)
    }
  }
  readonly refresh = async (): Promise<void> => {
    const turn = ++this.#turn
    let next: Answer<T>
    try {
      next = { value: await this.#load() }
    } catch (error) {
      next = { ...this.#now, error: messageOf(error) }
    }
    if (turn !== this.#turn) return
    this.#now = next
    for (const listener of this.#listeners) listener()
  }
}
export const useResource = <T>(resource: Resource<T>) =>
  useSyncExternalStore(resource.subscribe, resource.read, resource.read)
export const messageOf = (error: unknown): string =>
  error instanceof Error ? sayHeard(error.message) : say('Something went wrong')
/** Reads again and again while somebody shows it. */
export function polled<T>(load: () => Promise<T>, every: number): Resource<T> {
  const resource = new Resource(load),
    { subscribe } = resource
  let shown = 0,
    timer: ReturnType<typeof setInterval> | undefined
  return Object.assign(resource, {
    subscribe: (listener: () => void) => {
      const stop = subscribe(listener)
      if (shown++ === 0) timer = setInterval(() => void resource.refresh(), every)
      return () => {
        stop()
        if (--shown === 0) clearInterval(timer)
      }
    },
  })
}
/** Runs one action at a time and keeps what went wrong. */
export function useAction() {
  const [state, setState] = useState<{ readonly busy: boolean; readonly error?: string }>({ busy: false })
  const run = async (work: () => Promise<unknown>): Promise<void> => {
    if (state.busy) return
    setState({ busy: true })
    try {
      await work()
      setState({ busy: false })
    } catch (error) {
      setState({ busy: false, error: messageOf(error) })
    }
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
