import { Worker } from 'node:worker_threads'
import type { Script, ScriptAnswer } from '@agent-tables/engine'
import { Context, Duration, Effect, Layer, Semaphore } from 'effect'
import { keyOf, mostTime, type ScriptAsked } from '../rules/scripts.ts'

const workers = 2,
  /** For all scripts of one run together, in milliseconds. */
  mostForARun = 5_000,
  mostInARun = 1_000
/** What came of a script, and whether its thread can take the next one. */
interface Ended {
  readonly answer: ScriptAnswer
  readonly isWell: boolean
}
const problem = (problem: string): Ended => ({ answer: { problem }, isWell: false })

/**
 * Runs scripts in threads of their own, so that none of them holds up the server. The engine inside stops a script
 * after a second, but not in the middle of a function that is built in: `[].indexOf.call({ length: 1e15 }, 1)` never
 * asks for the time. So a thread that does not answer is ended from here.
 */
export class Scripts extends Context.Service<
  Scripts,
  { readonly run: (script: Script) => Effect.Effect<ScriptAnswer> }
>()('tables/Scripts') {
  static readonly layer = Layer.effect(
    Scripts,
    Effect.gen(function* () {
      const scope = yield* Effect.scope,
        places = Semaphore.makeUnsafe(workers),
        idle: Worker[] = [],
        all = new Set<Worker>()
      let isClosed = false
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          isClosed = true
          for (const worker of all) void worker.terminate()
        }),
      )

      const begin = Effect.gen(function* () {
        const worker = new Worker(new URL('./script-worker.ts', import.meta.url), {
          // Nothing of the server for a script that would get out of its engine.
          env: {},
          resourceLimits: { maxOldGenerationSizeMb: 128 },
        })
        all.add(worker)
        // Waiting for a script does not keep the server from stopping.
        worker.unref()
        worker.once('exit', () => {
          all.delete(worker)
          const at = idle.indexOf(worker)
          if (at >= 0) idle.splice(at, 1)
        })
        yield* Effect.callback<void>((resume) => {
          worker.once('error', (error) => resume(Effect.logError('A thread for scripts stopped:', error)))
          worker.once('exit', () => resume(Effect.void))
        }).pipe(Effect.forkIn(scope, { startImmediately: true }))
        return { worker, isNew: true }
      })
      const isReady = (worker: Worker) =>
        Effect.callback<boolean>((resume) => {
          worker.once('message', () => resume(Effect.succeed(true)))
          worker.once('exit', () => resume(Effect.succeed(false)))
        })
      const ask = (worker: Worker, asked: ScriptAsked) =>
        Effect.callback<Ended>((resume) => {
          const heard = (answer: ScriptAnswer) => end({ answer, isWell: true }),
            gone = () => end(problem('It needed too much memory')),
            leave = () => {
              worker.off('message', heard)
              worker.off('exit', gone)
            },
            end = (ended: Ended) => {
              leave()
              resume(Effect.succeed(ended))
            }
          worker.on('message', heard)
          worker.on('exit', gone)
          worker.postMessage(asked)
          return Effect.sync(leave)
        }).pipe(
          Effect.timeoutOrElse({
            duration: mostTime + 500,
            orElse: () => Effect.succeed(problem('It took longer than a second')),
          }),
        )

      const runNow = (asked: ScriptAsked) =>
        Effect.acquireUseRelease(
          Effect.suspend(() => {
            const worker = idle.pop()
            return worker === undefined ? begin : Effect.succeed({ worker, isNew: false })
          }),
          ({ worker, isNew }) =>
            Effect.gen(function* () {
              // If it cannot even start, the next one would not either.
              if (isNew && !(yield* isReady(worker))) return problem('Scripts cannot run on this server')
              return yield* ask(worker, asked)
            }),
          ({ worker }, exit) =>
            Effect.sync(() => {
              if (exit._tag === 'Success' && exit.value.isWell && all.has(worker)) idle.push(worker)
              else {
                all.delete(worker)
                void worker.terminate()
              }
            }),
        )
      return Scripts.of({
        run: ({ code, input }) =>
          places.withPermit(
            Effect.suspend(() =>
              isClosed
                ? Effect.succeed({ problem: 'The server is stopping' })
                : Effect.map(runNow({ code, input: JSON.stringify(input) }), ({ answer }) => answer),
            ),
          ),
      })
    }),
  )
}

/** What the scripts of one run gave so far. A run that spent its time gets no more answers, only a problem. */
export interface Answers {
  readonly answer: (script: Script) => ScriptAnswer | undefined
  /** Runs those that have no answer yet, one after another. */
  readonly find: (wants: readonly Script[]) => Effect.Effect<void>
}
export function answersFrom(scripts: Scripts['Service']): Answers {
  const known = new Map<string, ScriptAnswer>()
  let spent = 0
  const answer = (script: Script): ScriptAnswer | undefined =>
    known.get(keyOf(script)) ??
    (spent > mostForARun || known.size >= mostInARun
      ? { problem: `The scripts of one run take at most ${mostForARun / 1_000} seconds together` }
      : undefined)
  return {
    answer,
    find: Effect.fnUntraced(function* (wants) {
      for (const script of wants) {
        if (answer(script) !== undefined) continue
        const [took, given] = yield* Effect.timed(scripts.run(script))
        known.set(keyOf(script), given)
        spent += Duration.toMillis(took)
      }
    }),
  }
}
