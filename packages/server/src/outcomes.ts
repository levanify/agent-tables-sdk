import { randomUUID } from 'node:crypto'
import type { Store } from './store.ts'

export interface Outcome {
  id: string
  organization: string
  product: 'tables'
  revision: number
  trace: string | null
  via: string
  at: string
}
export type Publish = (event: Outcome, signal: AbortSignal) => Promise<void>

/** A lease can expire after delivery but before acknowledgment. The consumer deduplicates by id. */
export function delivery(store: Store, publish: Publish, now = Date.now) {
  let closed = false
  const stop = new AbortController()
  async function flush() {
    if (closed) return false
    const lease = randomUUID()
    const row = store.together(() => {
      const found = store.one(
        `SELECT * FROM edit_outcomes WHERE organization IS NOT NULL AND due<=?
        ORDER BY due,sequence LIMIT 1`,
        now(),
      )
      if (found)
        store.run(
          'UPDATE edit_outcomes SET lease=?, due=? WHERE sequence=?',
          lease,
          now() + 30_000,
          found['sequence'] ?? null,
        )
      return found
    })
    if (!row) return false
    const event: Outcome = {
      id: String(row['event']),
      organization: String(row['organization']),
      product: 'tables',
      revision: Number(row['revision']),
      trace: row['trace'] === null ? null : String(row['trace']),
      via: String(row['via']),
      at: String(row['at']),
    }
    try {
      await publish(event, AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]))
    } catch {
      const delay = Math.min(300_000, 1000 * 2 ** Math.min(10, Number(row['tries'])))
      if (!closed)
        store.run('UPDATE edit_outcomes SET lease=NULL,due=?,tries=tries+1 WHERE lease=?', now() + delay, lease)
      return false
    }
    if (!closed) store.run('UPDATE edit_outcomes SET lease=NULL,due=NULL WHERE lease=?', lease)
    return true
  }
  const pending = (organization: string) =>
    store.one(
      'SELECT COUNT(*) AS total,MIN(at) AS oldest, MAX(tries) AS retries FROM edit_outcomes WHERE organization=? AND due IS NOT NULL',
      organization,
    )
  let timer: ReturnType<typeof setTimeout> | undefined
  const start = () => {
    const tick = async () => {
      const more = await flush().catch(() => {
        console.error('Tables outcome storage unavailable')
        return false
      })
      if (!closed) timer = setTimeout(tick, more ? 0 : 1000)
    }
    timer = setTimeout(tick, 0)
  }
  return {
    flush,
    pending,
    start,
    close() {
      closed = true
      stop.abort()
      clearTimeout(timer)
    },
  }
}
