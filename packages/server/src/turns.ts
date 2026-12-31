import { AsyncLocalStorage } from 'node:async_hooks'
import type { Transaction } from '@agent-kit/database'
import type { Database } from './store.ts'

/** Work that happens one after another, for each key by itself. */
export class Queue {
  readonly #last = new Map<string, Promise<void>>()
  isBusy(key: string): boolean {
    return this.#last.has(key)
  }
  add<T>(key: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.#last.get(key) ?? Promise.resolve()).then(work),
      over = mine.then(
        () => undefined,
        () => undefined,
      )
    this.#last.set(key, over)
    void over.then(() => {
      if (this.#last.get(key) === over) this.#last.delete(key)
    })
    return mine
  }
}

/**
 * One thing at a time for each base. Whatever is written because of what was read, such as a limit or the next
 * revision, is a turn. Here they wait in a queue, so that a busy base does not take all connections to the database,
 * and a lock keeps apart what another server does with the same base.
 */
export class Turns {
  readonly #db: Database
  readonly #queue = new Queue()
  readonly #inside = new AsyncLocalStorage<{ isOver: boolean }>()
  constructor(db: Database) {
    this.#db = db
  }
  take<T>(base: string, work: () => Promise<T>): Promise<T> {
    if (this.#inside.getStore()?.isOver === false) throw new Error('A turn inside of a turn would wait for itself')
    return this.#queue.add(base, async () => {
      const mine = { isOver: false }
      try {
        return await this.#inside.run(mine, work)
      } finally {
        mine.isOver = true
      }
    })
  }
  /** A turn that is one transaction. */
  save<T>(base: string, work: (sql: Transaction) => Promise<T>): Promise<T> {
    return this.take(base, () => this.transaction(base, work))
  }
  /** For somebody who has the turn already. */
  transaction<T>(base: string, work: (sql: Transaction) => Promise<T>): Promise<T> {
    return this.#db.transaction(work, { lock: `base:${base}` })
  }
}
