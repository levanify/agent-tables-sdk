import { useSyncExternalStore } from 'react'
import type { Stop } from './lifetime.ts'

export interface Followed {
  readonly follow: (part: string, go: () => void) => Stop
}
export const usePart = <Value>(from: Followed, part: string, read: () => Value): Value =>
  useSyncExternalStore((go) => from.follow(part, go), read)

export class Followers implements Followed {
  readonly #sets = new Map<string, Set<() => void>>()
  readonly follow = (part: string, go: () => void): Stop => {
    const set = this.#sets.get(part) ?? new Set()
    this.#sets.set(part, set.add(go))
    return () => {
      set.delete(go)
      if (set.size === 0 && this.#sets.get(part) === set) this.#sets.delete(part)
    }
  }
  readonly tell = (part: string): void => {
    for (const go of this.#sets.get(part) ?? []) go()
  }
  get count(): number {
    return [...this.#sets.values()].reduce((n, set) => n + set.size, 0)
  }
}
