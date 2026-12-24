import type { Ran } from '@agent-tables/engine'
import { z } from 'zod'
import type { Clock } from './clock.ts'
import type { Store } from './store.ts'

const kept = 200
/** What a step did. The last four are there for one that sends. */
const noted = z.object({
  step: z.string(),
  says: z.string(),
  waiting: z.int().optional(),
  sent: z.int().optional(),
  problem: z.string().optional(),
  /** When a send that failed is tried again. */
  again: z.string().optional(),
})
type Noted = z.output<typeof noted>
export interface Run {
  readonly id: string
  readonly workflow: string
  readonly records: number
  readonly problem?: string | undefined
  readonly steps: readonly Ran[]
}

/** What workflows did, for people to look back on. */
export class Runs {
  readonly #store: Store
  readonly #clock: Clock
  constructor(store: Store, clock: Clock) {
    this.#store = store
    this.#clock = clock
  }
  add(base: string, { id, workflow, records, problem, steps }: Run, started: number, sends: readonly number[] = []) {
    const notes: Noted[] = steps.map(({ step, says }, at) => {
      const waiting = sends.filter((one) => one === at).length
      return { step, says, ...(waiting === 0 ? {} : { waiting, sent: 0 }) }
    })
    this.#store.run(
      'INSERT INTO runs (base, at, workflow, records, problem, id, took, steps) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      base,
      new Date(started).toISOString(),
      workflow,
      records,
      problem ?? null,
      id,
      this.#clock.now() - started,
      JSON.stringify(notes),
    )
    this.#store.run(
      'DELETE FROM runs WHERE base = ? AND rowid NOT IN (SELECT rowid FROM runs WHERE base = ? ORDER BY rowid DESC LIMIT ?)',
      base,
      base,
      kept,
    )
  }
  fail(id: string, problem: string): void {
    this.#store.run('UPDATE runs SET problem = ? WHERE id = ?', problem, id)
  }
  /** Notes how a send went. `again` says when a failed one is tried again. */
  sent(id: string, at: number, problem: string | undefined, again: number | undefined): void {
    const row = this.#store.one('SELECT at, steps, problem FROM runs WHERE id = ?', id)
    if (row === undefined) return
    const steps = stepsIn(row.steps).map((step, index): Noted => {
      if (index !== at) return step
      const { waiting = 0, sent = 0, problem: _problem, again: _again, ...rest } = step
      return {
        ...rest,
        waiting: again === undefined ? waiting - 1 : waiting,
        sent: problem === undefined ? sent + 1 : sent,
        ...(problem === undefined ? {} : { problem }),
        ...(again === undefined ? {} : { again: new Date(again).toISOString() }),
      }
    })
    // The first thing that went wrong for good is what the run says.
    const wrong = row.problem ?? (again === undefined ? problem : undefined) ?? null
    this.#store.run(
      'UPDATE runs SET steps = ?, problem = ?, took = ? WHERE id = ?',
      JSON.stringify(steps),
      wrong,
      this.#clock.now() - Date.parse(String(row.at)),
      id,
    )
  }
  /** Newest first. */
  list(base: string) {
    return this.#store
      .all('SELECT id, at, workflow, records, problem, took, steps FROM runs WHERE base = ? ORDER BY rowid DESC', base)
      .map((row) => {
        const steps = stepsIn(row.steps)
        return {
          id: row.id === null ? null : String(row.id),
          at: String(row.at),
          workflow: String(row.workflow),
          records: Number(row.records),
          problem: row.problem === null ? null : String(row.problem),
          /** In milliseconds, waiting for other servers included. */
          took: row.took === null ? null : Number(row.took),
          /** How many sends are still to go. */
          waiting: steps.reduce((sum, { waiting = 0 }) => sum + waiting, 0),
          steps,
        }
      })
  }
}
const stepsIn = (stored: unknown): readonly Noted[] =>
  typeof stored === 'string' ? z.array(noted).parse(JSON.parse(stored)) : []
