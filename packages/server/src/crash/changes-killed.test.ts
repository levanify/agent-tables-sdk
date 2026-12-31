/** The same as in changes.test.ts, where the answer is lost: the connection is cut, or the whole program ends. */
import { beforeAll, expect, test } from 'vitest'
import { addPerson, forAll, listenTo, newBase, Program, type Reply, sent, setDeal, sleep } from './support.ts'

let program: Program
beforeAll(async () => {
  const [started, end] = await forAll(() => Program.start())
  program = started
  return end
})
/** One of each kind of change, that can be sent again exactly as it was. */
async function round(base: Awaited<ReturnType<typeof newBase>>, name: string) {
  const { id: undoes } = await base.edit(setDeal(2)),
    revision = await base.revision()
  const post = (who: 'page' | 'agent', path: string, body: object) => (signal?: AbortSignal) =>
    program.fetch(path, {
      method: 'POST',
      headers: {
        ...(who === 'page'
          ? { Cookie: program.cookie, Origin: program.origin }
          : { Authorization: `Bearer ${program.key}`, Accept: 'application/json, text/event-stream' }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      ...(signal && { signal }),
    })
  const asked = (what: string) => ({
    ...{ revision, says: 'Add', edits: [addPerson(`${name} ${what}`)] },
  })
  return {
    names: ['key', 'mcp', 'page', 'v1'].map((what) => `${name} ${what}`),
    sends: [
      post('page', `${base.path}/changes`, sent(`change ${name}`, revision, [addPerson(`${name} page`)])),
      post('agent', `${base.v1}/edits`, { ...asked('v1'), changeId: 'add-1' }),
      post('agent', `${base.v1}/edits`, { ...asked('key'), operationKey: name }),
      post('agent', '/mcp', {
        ...{ jsonrpc: '2.0', id: 1, method: 'tools/call' },
        params: { name: 'edit_base', arguments: { base: base.id, ...asked('mcp'), changeId: 'add-1' } },
      }),
      post('page', `${base.path}/undo`, { changeId: `undo of ${name}`, session: 'session-1', undoes }),
      post('agent', `${base.v1}/import`, { name: `Table ${name}`, csv: 'Cup\nBlue\n', changeId: 'csv-1' }),
    ],
  }
}
type Round = Awaited<ReturnType<typeof round>>
const changesOf = (base: string) =>
  program.rows('SELECT revision, change_id FROM changes WHERE base = $1 ORDER BY revision', [base])
/** What each of them says when it is sent again. */
const again = ({ sends }: Round): Promise<readonly Reply[]> =>
  Promise.all(
    sends.map(async (send) => {
      const response = await send()
      return { status: response.status, body: await response.json() }
    }),
  )
async function happenedOnce(base: Awaited<ReturnType<typeof newBase>>, rounds: readonly Round[]) {
  expect(await base.texts()).toEqual(['Ada', ...rounds.flatMap(({ names }) => names)].toSorted())
  expect(await base.deal()).toBe(1)
  // Two tables from the start, and one from the file of each round.
  expect(Object.values((await base.read()).base.tables)).toHaveLength(2 + rounds.length)
}

test('a connection that is cut at any moment loses no change and doubles none', async () => {
  const base = await newBase(program.page.bind(program)),
    rounds: Round[] = []
  for (const [at, wait] of [0, 2, 5, 10, 20, 40].entries()) {
    const next = await round(base, `Cut ${at}`),
      cut = new AbortController()
    rounds.push(next)
    const first = next.sends.map((send) => send(cut.signal).catch(() => undefined))
    await sleep(wait)
    cut.abort()
    // Sent again at once, while the first may still be at work.
    for (const { status } of await again(next)) expect(status).toBe(200)
    await Promise.all(first)
  }
  await happenedOnce(base, rounds)
  // The change before each round, and the six of it.
  expect(await base.revision()).toBe(1 + rounds.length * 7)
})

test('a program that is killed at any moment loses no change that was answered and doubles none', async () => {
  const base = await newBase(program.page.bind(program)),
    rounds: Round[] = []
  for (const [at, wait] of [5, 25, 60].entries()) {
    const next = await round(base, `Killed ${at}`)
    rounds.push(next)
    const answered = next.sends.map(async (send) => {
      const response = await send()
      return { status: response.status, body: await response.json() }
    })
    const all = Promise.allSettled(answered)
    await sleep(wait)
    await program.kill()
    const before = await all,
      kept = new Set((await changesOf(base.id)).map(({ revision }) => Number(revision)))
    await program.again()
    // Nothing is there in part: the revisions have no gap, and the last one is that of the base.
    expect([...kept]).toEqual(Array.from({ length: kept.size }, (_, at) => at + 1))
    expect(await base.revision()).toBe(kept.size)
    const after = await again(next)
    for (const [index, one] of before.entries()) {
      expect(after[index]?.status).toBe(200)
      if (one.status === 'fulfilled') expect(after[index]).toEqual(one.value)
    }
  }
  await happenedOnce(base, rounds)
  expect(await base.revision()).toBe(1 + rounds.length * 7)
})

test('a change that others have seen is there after a kill, although its author never heard so', async () => {
  const base = await newBase(program.page.bind(program)),
    line = listenTo(await program.fetch(`${base.path}/live`, { headers: { Cookie: program.cookie } })),
    next = await round(base, 'Seen')
  const lost = Promise.allSettled(next.sends.map((send) => send()))
  // The change that prepares the round came over the line before.
  await expect.poll(() => line.revisions().length, { interval: 1 }).toBeGreaterThan(2)
  await program.kill()
  await lost
  const seen = Math.max(...line.revisions())
  expect((await changesOf(base.id)).length).toBeGreaterThanOrEqual(seen)
  await program.again()
  for (const { status } of await again(next)) expect(status).toBe(200)
  await happenedOnce(base, [next])
})

test('after a normal end the same answers come from what is stored', async () => {
  const base = await newBase(program.page.bind(program)),
    next = await round(base, 'Ended'),
    first = await again(next)
  expect((await program.stop()).code).toBe(0)
  await program.again()
  expect(await again(next)).toEqual(first)
  await happenedOnce(base, [next])
})
