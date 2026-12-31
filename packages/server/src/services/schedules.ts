import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { type Base, nextAfter, type Workflow } from '@agent-tables/engine'
import { Context, Effect, Layer } from 'effect'
import { Time } from './time.ts'

/** The plan of a workflow that is on and has one. */
export const planOf = (workflow: Workflow | undefined) =>
  workflow?.on === true && workflow.when === 'schedule' ? workflow.schedule : undefined

/** When each schedule runs next. It is kept in the database, so a restart neither forgets one nor runs it twice. */
export class Schedules extends Context.Service<
  Schedules,
  {
    /** Follows the workflows of a base, in a turn with it. A plan that stays the same keeps its next time. */
    readonly follow: (base: string, now: Base) => Effect.Effect<void, DatabaseError>
    readonly due: Effect.Effect<readonly { readonly base: string; readonly workflow: string }[], DatabaseError>
    /**
     * Moves on to the first time that is still to come, so that one that was missed often runs once. Says whether it
     * was due: somebody else can have run it by now. In the transaction of the run.
     */
    readonly moveOn: (base: string, workflow: Workflow) => Effect.Effect<boolean, DatabaseError>
    /** When the next one is due that is not due yet. */
    readonly next: Effect.Effect<number | undefined, DatabaseError>
  }
>()('tables/Schedules') {
  static readonly layer = Layer.effect(
    Schedules,
    Effect.gen(function* () {
      const db = yield* Database,
        time = yield* Time
      return Schedules.of({
        follow: Effect.fnUntraced(function* (base, { workflows }) {
          const rows = yield* db.all('SELECT workflow, plan FROM schedules WHERE base = $1', [base]),
            known = new Map(rows.map(({ workflow, plan }) => [String(workflow), String(plan)]))
          for (const workflow of Object.values(workflows)) {
            const plan = planOf(workflow)
            if (plan === undefined) continue
            const text = JSON.stringify(plan),
              isSame = known.get(workflow.id) === text
            known.delete(workflow.id)
            if (!isSame)
              yield* db.run(
                `INSERT INTO schedules VALUES ($1, $2, $3, $4)
                 ON CONFLICT (base, workflow) DO UPDATE SET plan = excluded.plan, next = excluded.next`,
                [base, workflow.id, text, nextAfter(plan, yield* time.now) ?? null],
              )
          }
          if (known.size > 0)
            yield* db.run('DELETE FROM schedules WHERE base = $1 AND workflow = ANY($2)', [base, [...known.keys()]])
        }),
        due: Effect.gen(function* () {
          const rows = yield* db.all(
            `SELECT s.base, s.workflow FROM schedules s JOIN bases b ON b.id = s.base
             WHERE s.next <= $1 AND b.deleted IS NULL ORDER BY s.next, s.base, s.workflow LIMIT 100`,
            [yield* time.now],
          )
          return rows.map(({ base, workflow }) => ({ base: String(base), workflow: String(workflow) }))
        }),
        moveOn: Effect.fnUntraced(function* (base, workflow) {
          const plan = planOf(workflow),
            now = yield* time.now
          const moved = yield* db.run(
            'UPDATE schedules SET next = $1 WHERE base = $2 AND workflow = $3 AND next <= $4',
            [(plan === undefined ? undefined : nextAfter(plan, now)) ?? null, base, workflow.id, now],
          )
          return moved > 0
        }),
        next: Effect.gen(function* () {
          const row = yield* db.one('SELECT min(next) AS next FROM schedules WHERE next > $1', [yield* time.now])
          return typeof row?.next === 'number' ? row.next : undefined
        }),
      })
    }),
  )
}
