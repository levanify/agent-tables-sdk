/** What a change sets off, where whoever made it leaves or the server ends right after the change was saved. */
import { Database as DatabaseService, DatabaseUnavailable } from '@agent-kit/database/effect'
import { handlerOf } from '@agent-kit/product/effect'
import { Deferred, Effect, Fiber, Layer, ManagedRuntime } from 'effect'
import { expect, test } from 'vitest'
import { crew } from '../crew.ts'
import { tablesApp, tablesLayer } from '../effect.ts'
import { openStore } from '../store.ts'
import { TestClock, testDatabase } from '../test-server.ts'
import { addPerson, closing, type Fetch, newBase, origin, replyOf, sent } from './support.ts'

const log = (Text: string) => ({ kind: 'add', table: 'Log', values: { Text } })
const flow = (id: string, steps: readonly object[], more: object = {}) => ({
  ...{ edit: 'addWorkflow', table: 'People', id: `w_${id}`, name: id, when: 'added', steps },
  ...more,
})
const script = { id: 's_js', kind: 'script', input: { name: '{Name}' }, code: 'output = "Hi " + input.name' }
const flows = [
    flow('One', [log('One {Name}')]),
    flow('Two', [log('Two {Name}')]),
    flow('Js', [script, log('{s_js.output}')]),
  ],
  did = ['Hi Grace', 'One Grace', 'Two Grace']

/**
 * A database that several servers have, and one that holds on right after a transaction whose work `holds` finds. With
 * `isLost` the connection is gone then, so the server does not hear that the transaction was saved.
 */
async function setUp() {
  const { url, remove } = await testDatabase(),
    store = await openStore({ url }),
    team = crew(origin),
    ann = team.join('ann'),
    clock = new TestClock()
  closing.push(async () => {
    await store.close()
    await remove()
  })
  const start = (holds = '', isLost = false) => {
    const saved = Deferred.makeUnsafe<void>(),
      goOn = Deferred.makeUnsafe<void>()
    let isHeld = false
    const database = Layer.effect(
      DatabaseService,
      Effect.map(DatabaseService, (db) => {
        const hold = Effect.gen(function* () {
          if (isHeld || holds === '' || (yield* db.isInside) || (yield* db.one(holds)) === undefined) return
          isHeld = true
          yield* Deferred.succeed(saved, undefined)
          if (isLost) return yield* new DatabaseUnavailable({ maybeSaved: true, reason: 'lost' })
          yield* Deferred.await(goOn)
        })
        return DatabaseService.of({
          ...db,
          transaction: (work, options) => Effect.tap(db.transaction(work, options), () => hold),
        })
      }),
    ).pipe(Layer.provide(DatabaseService.layerFrom(store)))
    // It stays when a server ends, for the next one.
    const kept = { ...store, close: async () => undefined },
      settings = { people: team.people, database: kept, origin, clock, secret: 'x'.repeat(40), checkEvery: 3_600_000 },
      runtime = ManagedRuntime.make(tablesLayer(settings, database)),
      handle = handlerOf(tablesApp(origin))
    const requestOf = (path: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      headers.set('Cookie', headers.get('Cookie') ?? ann.cookie)
      headers.set('Origin', origin)
      return new Request(new URL(path, origin), { ...init, headers })
    }
    const fetch: Fetch = (path, init) => runtime.runPromise(handle(requestOf(path, init)))
    const page = async (method: string, path: string, body?: unknown) =>
      replyOf(await fetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
    const stop = () => runtime.dispose()
    closing.push(async () => {
      Deferred.doneUnsafe(goOn, Effect.void)
      await stop()
    })
    return {
      ...{ fetch, page, stop },
      /** Asks as somebody who can leave, as `serve` lets them. */
      ask: (method: string, path: string, body: unknown) =>
        runtime.runFork(handle(requestOf(path, { method, body: JSON.stringify(body) }))),
      saved: Effect.runPromise(Deferred.await(saved)),
      goOn: () => Deferred.doneUnsafe(goOn, Effect.void),
    }
  }
  return { store, clock, start }
}
const change = 'change-of-grace'

/** A change is saved, and what it sets off has not begun. */
async function saved(isLost = false) {
  const { store, clock, start } = await setUp(),
    server = start(`SELECT 1 FROM changes WHERE change_id = '${change}'`, isLost),
    base = await newBase(server.page)
  await base.edit(...flows)
  // It has looked after what waited from before.
  await clock.pass(0)
  const body = sent(change, await base.revision(), [addPerson('Grace')]),
    asked = server.ask('POST', `${base.path}/changes`, body)
  await server.saved
  return { store, clock, start, server, base, asked, body }
}
type Saved = Awaited<ReturnType<typeof saved>>
/** On this server all of it has happened once, and sending the change again adds nothing. */
async function happenedOnce({ base, body, clock }: Saved, { page }: ReturnType<Saved['start']>) {
  const read = async () => {
    await clock.pass(0)
    const { tables } = (await page('GET', base.path)).body.base
    return Object.values<{ values: { f_text: string } }>(tables.t_log.records)
      .map(({ values }) => values.f_text)
      .toSorted()
  }
  // The thread of the first script takes a moment to start.
  await expect.poll(read, { timeout: 60_000 }).toEqual(did)
  expect((await page('POST', `${base.path}/changes`, body)).status).toBe(200)
  expect(await read()).toEqual(did)
  const { runs } = (await page('GET', `${base.path}/runs`)).body
  expect(runs.map((run: { workflow: string; problem: unknown }) => [run.workflow, run.problem]).toSorted()).toEqual([
    ['w_Js', null],
    ['w_One', null],
    ['w_Two', null],
  ])
}

test('it happens when whoever made the change leaves', async () => {
  const now = await saved(),
    left = Effect.runPromise(Fiber.interrupt(now.asked))
  now.server.goOn()
  await left
  await happenedOnce(now, now.server)
})
test('it happens when the server is stopped', async () => {
  const now = await saved(),
    stopped = now.server.stop()
  now.server.goOn()
  await stopped
  await happenedOnce(now, now.start())
})
test('it happens at the next start when the server is killed, and only once if two servers know of it', async () => {
  const now = await saved(),
    next = now.start()
  // As a kill leaves it: the first server does nothing more.
  await happenedOnce(now, next)
  now.server.goOn()
  await Effect.runPromise(Fiber.await(now.asked))
  await happenedOnce(now, next)
})

test('it happens a minute later when the connection broke right after the change was saved, without a restart', async () => {
  const now = await saved(true),
    { store, clock, server, asked } = now
  await Effect.runPromise(Fiber.await(asked))
  const waiting = async () => (await store.all('SELECT id FROM script_runs')).length
  await clock.pass(30_000)
  expect(await waiting()).toBe(3)
  // It looks as often as this.
  await clock.pass(clock.lookEvery)
  await happenedOnce(now, server)
  expect(await waiting()).toBe(0)
})

test('a run that waited does what its workflow said when the change was made, and is given up after three starts', async () => {
  const now = await saved(),
    { store, clock, base, start } = now,
    { page } = start()
  await store.run("UPDATE script_runs SET tries = 3 WHERE due LIKE '%w_One%'")
  // The time of the server stands still, so nothing that waited has begun.
  const { revision } = (await page('GET', base.path)).body
  const edits = [
    { edit: 'deleteWorkflow', workflow: 'Two' },
    { edit: 'changeWorkflow', workflow: 'Js', on: false },
  ]
  expect((await page('POST', `${base.path}/changes`, sent('change-of-flows', revision, edits))).status).toBe(200)
  const runs = async () => {
    await clock.pass(0)
    const { body } = await page('GET', `${base.path}/runs`)
    return body.runs.map((run: { workflow: string; problem: unknown }) => [run.workflow, run.problem]).toSorted()
  }
  await expect.poll(runs, { timeout: 60_000 }).toEqual([
    ['w_Js', null],
    ['w_One', 'The server stopped each time while this ran'],
    ['w_Two', null],
  ])
  const { tables } = (await page('GET', base.path)).body.base
  expect(Object.keys(tables.t_log.records)).toHaveLength(2)
  expect(await store.all('SELECT id FROM script_runs')).toEqual([])
})
test('nothing happens in a base that was deleted before its runs', async () => {
  const { store, clock, base, start } = await saved(),
    { page } = start()
  expect((await page('DELETE', base.path)).status).toBe(200)
  const left = async () => {
    await clock.pass(0)
    return store.all('SELECT id FROM script_runs')
  }
  await expect.poll(left, { timeout: 60_000 }).toEqual([])
  expect(await store.all('SELECT id FROM runs')).toEqual([])
  expect(await store.all("SELECT id FROM changes WHERE by LIKE 'workflow%'")).toEqual([])
})
