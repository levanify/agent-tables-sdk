import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { delivery, type Outcome } from './outcomes.ts'
import { openStore } from './store.ts'

test('retries across restarts and one collector can reconcile a lost acknowledgment', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'outcomes-')),
    path = join(folder, 'test.sqlite')
  let db = openStore(path),
    clock = 1000
  try {
    db.run(
      "INSERT INTO bases(id,organization,title,revision,snapshot,snapshot_at,created,updated) VALUES ('b','acme','Secret',1,x'01',1,'today','today')",
    )
    db.run(
      "INSERT INTO edit_outcomes(base,revision,actor,via,at,event,organization) VALUES('b',1,'secret','web','today','unique','acme')",
    )
    const seen = new Set<string>()
    const consume = async (event: Outcome) => {
      expect(JSON.stringify(event)).not.toMatch(/secret/i)
      seen.add(event.id)
    }
    const first = delivery(
      db,
      async (event) => {
        await consume(event)
        throw Error('lost ack')
      },
      () => clock,
    )
    expect(await first.flush()).toBe(false)
    expect(first.pending('acme')).toMatchObject({ total: 1, retries: 1 })
    expect(first.pending('other')).toMatchObject({ total: 0 })
    first.close()
    db.close()
    db = openStore(path)
    const next = delivery(db, consume, () => clock)
    expect(await next.flush()).toBe(false)
    clock += 1001
    expect((await Promise.all([next.flush(), next.flush()])).sort()).toEqual([false, true])
    expect(seen.size).toBe(1)
    expect(next.pending('acme')).toMatchObject({ total: 0 })
    next.close()
  } finally {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
