import { useSyncExternalStore } from 'react'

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
  constructor(load: () => Promise<T>) {
    this.#load = load
  }
  readonly read = () => this.#now
  readonly subscribe = (listener: () => void): (() => void) => {
    const isFirst = this.#listeners.size === 0
    this.#listeners.add(listener)
    if (isFirst) void this.refresh()
    return () => this.#listeners.delete(listener)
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
export const useResource = <T>(resource: Resource<T>) => useSyncExternalStore(resource.subscribe, resource.read)
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong')
