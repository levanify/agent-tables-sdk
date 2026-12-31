import type { Sql } from '@agent-kit/database'
import type { Ran } from '@agent-tables/engine'
import { int, stored as read } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import type { Clock } from './clock.ts'
import type { Database } from './store.ts'

const kept = 200
/** What a step did. The last four are there for one that sends. */
const noted = Schema.Struct({
  step: Schema.String,
  says: Schema.String,
  waiting: Schema.optional(int),
  sent: Schema.optional(int),
  problem: Schema.optional(Schema.String),
  /** When a send that failed is tried again. */
  again: Schema.optional(Schema.String),
})
type Noted = typeof noted.Type
const notedIn = read(Schema.Array(noted))
export interface Run {
  readonly id: string
  readonly workflow: string
  readonly records: number
  readonly problem?: string | undefined
  readonly steps: readonly Ran[]
}

/** What workflows did, for people to look back on. */
export class Runs {
  readonly #db: Database
  readonly #clock: Clock
  constructor(db: Database, clock: Clock) {
    this.#db = db
    this.#clock = clock
  }
  async add(
    sql: Sql,
    base: string,
    { id, workflow, records, problem, steps }: Run,
    started: number,
    sends: readonly number[] = [],
  ): Promise<void> {
    const notes: Noted[] = steps.map(({ step, says }, at) => {
      const waiting = sends.filter((one) => one === at).length
      return { step, says, ...(waiting === 0 ? {} : { waiting, sent: 0 }) }
    })
    await sql.run(
      `INSERT INTO runs (base, at, workflow, records, problem, id, took, steps)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        ...[base, new Date(started).toISOString(), workflow, records, problem ?? null, id],
        ...[this.#clock.now() - started, JSON.stringify(notes)],
      ],
    )
    await sql.run(
      `DELETE FROM runs WHERE base = $1 AND nr <=
       (SELECT nr FROM runs WHERE base = $1 ORDER BY nr DESC OFFSET $2 LIMIT 1)`,
      [base, kept],
    )
  }
  async fail(sql: Sql, id: string, problem: string): Promise<void> {
    await sql.run('UPDATE runs SET problem = $1 WHERE id = $2', [problem, id])
  }
  /** Notes how a send went. `again` says when a failed one is tried again. */
  async sent(sql: Sql, id: string, at: number, problem: string | undefined, again: number | undefined): Promise<void> {
    // The sends of one run finish in any order.
    const row = await sql.one('SELECT at, steps, problem FROM runs WHERE id = $1 FOR UPDATE', [id])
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
    await sql.run('UPDATE runs SET steps = $1, problem = $2, took = $3 WHERE id = $4', [
      ...[JSON.stringify(steps), wrong === null ? null : String(wrong)],
      ...[this.#clock.now() - Date.parse(String(row.at)), id],
    ])
  }
  /** Newest first. */
  async list(base: string) {
    const rows = await this.#db.all(
      'SELECT id, at, workflow, records, problem, took, steps FROM runs WHERE base = $1 ORDER BY nr DESC',
      [base],
    )
    return rows.map((row) => {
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
const stepsIn = (stored: unknown): readonly Noted[] => (typeof stored === 'string' ? notedIn(JSON.parse(stored)) : [])
