import { Database } from '@agent-kit/database/effect'
import { testLayer } from '@agent-kit/database/effect/testing'
import { Deferred, Effect, Fiber, Layer, ManagedRuntime } from 'effect'
import { expect, test } from 'vitest'
import { closing } from '../test-server.ts'
import { Turns } from './turns.ts'

const database = testLayer({ name: 'turns', migrations: ['CREATE TABLE notes (says TEXT NOT NULL)'] })
function turns() {
  const runtime = ManagedRuntime.make(Turns.layer.pipe(Layer.provideMerge(database)))
  closing.push(() => runtime.dispose())
  return runtime
}
const note = (says: string) => Effect.flatMap(Database, (db) => db.run('INSERT INTO notes VALUES ($1)', [says]))
const notes = Effect.map(
  Effect.flatMap(Database, (db) => db.all('SELECT says FROM notes ORDER BY says')),
  (rows) => rows.map(({ says }) => String(says)),
)

test('what belongs to a saved turn happens, also when whoever asked leaves right after it was saved', async () => {
  const runtime = turns(),
    done: string[] = []
  const program = Effect.gen(function* () {
    const { follow } = yield* Turns,
      saved = yield* Deferred.make<void>(),
      goOn = yield* Deferred.make<void>()
    const inside = Effect.gen(function* () {
      yield* Deferred.succeed(saved, undefined)
      yield* Deferred.await(goOn)
      done.push('told')
    })
    const after = Effect.map(note('followed'), () => void done.push('followed'))
    const asked = yield* Effect.forkChild(follow('a_1', note('saved'), inside, after))
    yield* Deferred.await(saved)
    const leaving = yield* Effect.forkChild(Fiber.interrupt(asked))
    yield* Effect.yieldNow
    yield* Deferred.succeed(goOn, undefined)
    yield* Fiber.join(leaving)
    return yield* notes
  })
  expect(await runtime.runPromise(program)).toEqual(['followed', 'saved'])
  expect(done).toEqual(['told', 'followed'])
})
test('nothing of a turn stays when whoever asked leaves before it was saved, and the next one goes on', async () => {
  const runtime = turns(),
    done: string[] = []
  const program = Effect.gen(function* () {
    const { follow } = yield* Turns,
      isIn = yield* Deferred.make<void>()
    const work = Effect.gen(function* () {
      yield* note('half')
      yield* Deferred.succeed(isIn, undefined)
      return yield* Effect.never
    })
    const log = (says: string) => Effect.sync(() => void done.push(says))
    const asked = yield* Effect.forkChild(follow('a_1', work, log('told'), log('followed')))
    yield* Deferred.await(isIn)
    yield* Fiber.interrupt(asked)
    yield* follow('a_1', note('next'), log('next told'), log('next followed'))
    return yield* notes
  })
  expect(await runtime.runPromise(program)).toEqual(['next'])
  expect(done).toEqual(['next told', 'next followed'])
})
