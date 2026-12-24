import { Worker } from 'node:worker_threads'
import type { Script, ScriptAnswer } from '@agent-tables/engine'
import { mostTime, type ScriptAsked } from './script-limits.ts'

const workers = 2,
  /** For all scripts of one run together, in milliseconds. */
  mostForARun = 5_000,
  mostInARun = 1_000
interface Job {
  readonly asked: ScriptAsked
  readonly done: (answer: ScriptAnswer) => void
}

/**
 * Runs scripts in threads of their own, so that none of them holds up the server. The engine inside stops a script
 * after a second, but not in the middle of a function that is built in: `[].indexOf.call({ length: 1e15 }, 1)` never
 * asks for the time. So a thread that does not answer is ended from here.
 */
export class Scripts {
  readonly #waiting: Job[] = []
  readonly #idle: Worker[] = []
  readonly #all = new Set<Worker>()
  #isClosed = false
  close(): void {
    this.#isClosed = true
    for (const worker of this.#all) void worker.terminate()
    for (const { done } of this.#waiting.splice(0)) done({ problem: 'The server is stopping' })
  }
  run({ code, input }: Script): Promise<ScriptAnswer> {
    return new Promise((done) => {
      this.#waiting.push({ asked: { code, input: JSON.stringify(input) }, done })
      this.#next()
    })
  }
  #next(): void {
    if (this.#isClosed || this.#waiting.length === 0) return
    const worker = this.#idle.pop()
    if (worker === undefined) {
      if (this.#all.size < workers) this.#start()
      return
    }
    const job = this.#waiting.shift()
    if (job !== undefined) this.#give(worker, job)
  }
  #start(): void {
    const worker = new Worker(new URL('./script-worker.ts', import.meta.url), {
      // Nothing of the server for a script that would get out of its engine.
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    })
    this.#all.add(worker)
    // Waiting for a script does not keep the server from stopping.
    worker.unref()
    let isReady = false
    worker.once('message', () => {
      isReady = true
      this.#idle.push(worker)
      this.#next()
    })
    worker.once('error', (error) => console.error('A thread for scripts stopped:', error))
    worker.once('exit', () => {
      this.#all.delete(worker)
      const at = this.#idle.indexOf(worker)
      if (at >= 0) this.#idle.splice(at, 1)
      // It could not even start, so the next one would not either.
      if (!isReady) this.#waiting.shift()?.done({ problem: 'Scripts cannot run on this server' })
      this.#next()
    })
  }
  #give(worker: Worker, { asked, done }: Job): void {
    let isDone = false
    const end = (answer: ScriptAnswer, isWell: boolean) => {
      if (isDone) return
      isDone = true
      clearTimeout(timer)
      worker.off('message', heard)
      worker.off('exit', gone)
      if (isWell) this.#idle.push(worker)
      else {
        this.#all.delete(worker)
        void worker.terminate()
      }
      done(answer)
      this.#next()
    }
    const heard = (answer: ScriptAnswer) => end(answer, true),
      gone = () => end({ problem: 'It needed too much memory' }, false),
      timer = setTimeout(() => end({ problem: 'It took longer than a second' }, false), mostTime + 500)
    worker.on('message', heard)
    worker.on('exit', gone)
    worker.postMessage(asked)
  }
}

/** What the scripts of one run gave so far. A run that spent its time gets no more answers, only a problem. */
export class Answers {
  readonly #scripts: Scripts
  readonly #known = new Map<string, ScriptAnswer>()
  #spent = 0
  constructor(scripts: Scripts) {
    this.#scripts = scripts
  }
  get #isSpent(): boolean {
    return this.#spent > mostForARun || this.#known.size >= mostInARun
  }
  readonly answer = (script: Script): ScriptAnswer | undefined =>
    this.#known.get(keyOf(script)) ??
    (this.#isSpent
      ? { problem: `The scripts of one run take at most ${mostForARun / 1_000} seconds together` }
      : undefined)
  async find(wants: readonly Script[]): Promise<void> {
    for (const script of wants) {
      if (this.answer(script) !== undefined) continue
      const start = performance.now()
      this.#known.set(keyOf(script), await this.#scripts.run(script))
      this.#spent += performance.now() - start
    }
  }
}
const keyOf = ({ code, input }: Script): string => JSON.stringify([code, input])
