import type { Sql } from '@agent-kit/database'
import { type Base, nextAfter, type Workflow } from '@agent-tables/engine'
import type { Clock } from './clock.ts'
import type { Database } from './store.ts'

/** The plan of a workflow that is on and has one. */
export const planOf = (workflow: Workflow | undefined) =>
  workflow?.on === true && workflow.when === 'schedule' ? workflow.schedule : undefined

/** When each schedule runs next. It is kept in the database, so a restart neither forgets one nor runs it twice. */
export class Schedules {
  readonly #db: Database
  readonly #clock: Clock
  constructor(db: Database, clock: Clock) {
    this.#db = db
    this.#clock = clock
  }
  /** Follows the workflows of a base, in a turn with it. A plan that stays the same keeps its next time. */
  async follow(sql: Sql, base: string, { workflows }: Base): Promise<void> {
    const rows = await sql.all('SELECT workflow, plan FROM schedules WHERE base = $1', [base]),
      known = new Map(rows.map(({ workflow, plan }) => [String(workflow), String(plan)]))
    for (const workflow of Object.values(workflows)) {
      const plan = planOf(workflow)
      if (plan === undefined) continue
      const text = JSON.stringify(plan),
        isSame = known.get(workflow.id) === text
      known.delete(workflow.id)
      if (!isSame)
        await sql.run(
          `INSERT INTO schedules VALUES ($1, $2, $3, $4)
           ON CONFLICT (base, workflow) DO UPDATE SET plan = excluded.plan, next = excluded.next`,
          [base, workflow.id, text, nextAfter(plan, this.#clock.now()) ?? null],
        )
    }
    if (known.size > 0)
      await sql.run('DELETE FROM schedules WHERE base = $1 AND workflow = ANY($2)', [base, [...known.keys()]])
  }
  async due() {
    const rows = await this.#db.all(
      `SELECT s.base, s.workflow FROM schedules s JOIN bases b ON b.id = s.base
       WHERE s.next <= $1 AND b.deleted IS NULL ORDER BY s.next, s.base, s.workflow LIMIT 100`,
      [this.#clock.now()],
    )
    return rows.map(({ base, workflow }) => ({ base: String(base), workflow: String(workflow) }))
  }
  /**
   * Moves on to the first time that is still to come, so that one that was missed often runs once. Says whether it was
   * due: somebody else can have run it by now.
   */
  async moveOn(sql: Sql, base: string, workflow: Workflow): Promise<boolean> {
    const plan = planOf(workflow),
      now = this.#clock.now()
    const moved = await sql.run('UPDATE schedules SET next = $1 WHERE base = $2 AND workflow = $3 AND next <= $4', [
      ...[(plan === undefined ? undefined : nextAfter(plan, now)) ?? null, base, workflow.id, now],
    ])
    return moved > 0
  }
  async next(): Promise<number | undefined> {
    const row = await this.#db.one('SELECT min(next) AS next FROM schedules WHERE next > $1', [this.#clock.now()])
    return typeof row?.next === 'number' ? row.next : undefined
  }
}
