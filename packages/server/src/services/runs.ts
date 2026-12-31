import { Database, type DatabaseError } from '@agent-kit/database/effect'
import type { Ran } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Context, Effect, Layer, Schema } from 'effect'
import { fromJson } from '../data/stored.ts'
import { momentOf } from '../rules/moments.ts'
import { notesAfter, notesOf, since } from '../rules/runs.ts'
import { type Noted, noted } from '../rules/work.ts'
import { Time } from './time.ts'

const kept = 200
export interface Run {
  readonly id: string
  readonly workflow: string
  readonly records: number
  readonly problem?: string | undefined
  readonly steps: readonly Ran[]
}
export interface Listed {
  readonly id: string | null
  readonly at: string
  readonly workflow: string
  readonly records: number
  readonly problem: string | null
  /** In milliseconds, waiting for other servers included. */
  readonly took: number | null
  /** How many sends are still to go. */
  readonly waiting: number
  readonly steps: readonly Noted[]
}
const notedIn = stored(Schema.Array(noted))
const notesIn = (text: unknown): readonly Noted[] => (typeof text === 'string' ? notedIn(fromJson(text)) : [])

/** What workflows did, for people to look back on. All but `list` belongs into the transaction of what it notes. */
export class Runs extends Context.Service<
  Runs,
  {
    /** `sends` has the place of a step once for each message of it that is still to go. */
    readonly add: (
      base: string,
      run: Run,
      started: number,
      sends?: readonly number[],
    ) => Effect.Effect<void, DatabaseError>
    readonly fail: (id: string, problem: string) => Effect.Effect<void, DatabaseError>
    /** Notes how a send went. `again` says when a failed one is tried again. */
    readonly sent: (
      id: string,
      step: number,
      problem: string | undefined,
      again: number | undefined,
    ) => Effect.Effect<void, DatabaseError>
    /** Newest first. */
    readonly list: (base: string) => Effect.Effect<readonly Listed[], DatabaseError>
  }
>()('tables/Runs') {
  static readonly layer = Layer.effect(
    Runs,
    Effect.gen(function* () {
      const db = yield* Database,
        time = yield* Time
      return Runs.of({
        add: Effect.fnUntraced(function* (base, { id, workflow, records, problem, steps }, started, sends = []) {
          yield* db.run(
            `INSERT INTO runs (base, at, workflow, records, problem, id, took, steps)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              ...[base, momentOf(started), workflow, records, problem ?? null, id],
              ...[(yield* time.now) - started, JSON.stringify(notesOf(steps, sends))],
            ],
          )
          yield* db.run(
            `DELETE FROM runs WHERE base = $1 AND nr <=
             (SELECT nr FROM runs WHERE base = $1 ORDER BY nr DESC OFFSET $2 LIMIT 1)`,
            [base, kept],
          )
        }),
        fail: (id, problem) => Effect.asVoid(db.run('UPDATE runs SET problem = $1 WHERE id = $2', [problem, id])),
        sent: Effect.fnUntraced(function* (id, step, problem, again) {
          // The sends of one run finish in any order.
          const row = yield* db.one('SELECT at, steps, problem FROM runs WHERE id = $1 FOR UPDATE', [id])
          if (row === undefined) return
          const steps = notesAfter(notesIn(row.steps), step, problem, again),
            // The first thing that went wrong for good is what the run says.
            wrong = row.problem ?? (again === undefined ? problem : undefined) ?? null
          yield* db.run('UPDATE runs SET steps = $1, problem = $2, took = $3 WHERE id = $4', [
            ...[JSON.stringify(steps), wrong === null ? null : String(wrong)],
            ...[since(String(row.at), yield* time.now), id],
          ])
        }),
        list: (base) =>
          Effect.map(
            db.all(
              'SELECT id, at, workflow, records, problem, took, steps FROM runs WHERE base = $1 ORDER BY nr DESC',
              [base],
            ),
            (rows) =>
              rows.map((row) => {
                const steps = notesIn(row.steps)
                return {
                  id: row.id === null ? null : String(row.id),
                  at: String(row.at),
                  workflow: String(row.workflow),
                  records: Number(row.records),
                  problem: row.problem === null ? null : String(row.problem),
                  took: row.took === null ? null : Number(row.took),
                  waiting: steps.reduce((sum, { waiting = 0 }) => sum + waiting, 0),
                  steps,
                }
              }),
          ),
      })
    }),
  )
}
