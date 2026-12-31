/** For tests: servers with a database of their own, time that stands still, and what is closed when a test is over. */
import { testDatabase } from '@agent-kit/database/testing'
import { afterEach } from 'vitest'
import type { Clock } from './clock.ts'
import { createTables, type Settings } from './index.ts'
import { type Database, openStore } from './store.ts'

export { testDatabase }
/** What to do after the test, the last one first. */
export const closing: (() => unknown)[] = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

let working = 0
async function counted<T>(work: Promise<T>): Promise<T> {
  working++
  try {
    return await work
  } finally {
    working--
  }
}
/** Until nothing reads or writes a database any more, so that all that a request set off has happened. */
export async function quiet(): Promise<void> {
  for (let calm = 0; calm < 4; calm = working === 0 ? calm + 1 : 0) await new Promise((done) => setImmediate(done))
}

/** An empty database, for who ends it by themselves. */
export async function emptyStore(): Promise<{ readonly database: Database; readonly end: () => Promise<void> }> {
  const { url, remove } = await testDatabase(),
    db = await openStore({ url })
  return {
    database: {
      all: (text, values) => counted(db.all(text, values)),
      one: (text, values) => counted(db.one(text, values)),
      query: (text, values) => counted(db.query(text, values)),
      run: (text, values) => counted(db.run(text, values)),
      transaction: (work, options) => counted(db.transaction(work, options)),
      copy: db.copy,
      close: async () => undefined,
    },
    end: async () => {
      await db.close()
      await remove()
    },
  }
}
/** An empty database for one test. It stays when a server closes it, so that the next one can go on with it. */
export async function newStore(): Promise<Database> {
  const { database, end } = await emptyStore()
  closing.push(end)
  return database
}
/** A server, on a new database if none is given. */
export async function serve({ database, ...settings }: Omit<Settings, 'database'> & { database?: Database }) {
  const tables = createTables({ ...settings, database: database ?? (await newStore()) })
  closing.push(tables.close)
  return tables
}

/** Time that stands still until a test moves it. */
export class TestClock implements Clock {
  #now: number
  readonly #waiting = new Set<{ readonly at: number; readonly wake: () => Promise<void> }>()
  constructor(start = '2026-01-05T10:00:00Z') {
    this.#now = Date.parse(start)
  }
  readonly now = () => this.#now
  /** Days pass in a test, and looking each minute would take it long. */
  readonly lookEvery = 10 * 60_000
  readonly after = (milliseconds: number, wake: () => Promise<void>) => {
    const one = { at: this.#now + milliseconds, wake }
    this.#waiting.add(one)
    return () => void this.#waiting.delete(one)
  }
  /** Moves on, and lets everything happen that is due in between. */
  async pass(milliseconds: number): Promise<void> {
    const end = this.#now + milliseconds
    for (;;) {
      await quiet()
      const [next] = [...this.#waiting].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)
      if (next === undefined) break
      this.#waiting.delete(next)
      this.#now = Math.max(this.#now, next.at)
      await next.wake()
    }
    this.#now = end
  }
}
