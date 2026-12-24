import { type Base, nextAfter, type Workflow } from '@agent-tables/engine'
import type { Clock } from './clock.ts'
import type { Store } from './store.ts'

/** The plan of a workflow that is on and has one. */
export const planOf = (workflow: Workflow | undefined) =>
  workflow?.on === true && workflow.when === 'schedule' ? workflow.schedule : undefined

/** When each schedule runs next. It is kept in the database, so a restart neither forgets one nor runs it twice. */
export class Schedules {
  readonly #store: Store
  readonly #clock: Clock
  constructor(store: Store, clock: Clock) {
    this.#store = store
    this.#clock = clock
  }
  /** Follows the workflows of a base. A plan that stays the same keeps its next time. */
  follow(base: string, { workflows }: Base): void {
    const known = new Map(
      this.#store
        .all('SELECT workflow, plan FROM schedules WHERE base = ?', base)
        .map(({ workflow, plan }) => [String(workflow), String(plan)]),
    )
    for (const workflow of Object.values(workflows)) {
      const plan = planOf(workflow)
      if (plan === undefined) continue
      const text = JSON.stringify(plan),
        isSame = known.get(workflow.id) === text
      known.delete(workflow.id)
      if (!isSame)
        this.#store.run(
          'INSERT OR REPLACE INTO schedules VALUES (?, ?, ?, ?)',
          base,
          workflow.id,
          text,
          nextAfter(plan, this.#clock.now()) ?? null,
        )
    }
    for (const id of known.keys()) this.#store.run('DELETE FROM schedules WHERE base = ? AND workflow = ?', base, id)
  }
  due() {
    return this.#store
      .all(
        `SELECT s.base, s.workflow FROM schedules s JOIN bases b ON b.id = s.base
         WHERE s.next <= ? AND b.deleted IS NULL ORDER BY s.next LIMIT 100`,
        this.#clock.now(),
      )
      .map(({ base, workflow }) => ({ base: String(base), workflow: String(workflow) }))
  }
  /** Moves on to the first time that is still to come, so that one that was missed often runs once. */
  moveOn(base: string, workflow: Workflow): void {
    const plan = planOf(workflow)
    this.#store.run(
      'UPDATE schedules SET next = ? WHERE base = ? AND workflow = ?',
      (plan === undefined ? undefined : nextAfter(plan, this.#clock.now())) ?? null,
      base,
      workflow.id,
    )
  }
  next(): number | undefined {
    const next = this.#store.one('SELECT min(next) AS next FROM schedules WHERE next > ?', this.#clock.now())?.next
    return typeof next === 'number' ? next : undefined
  }
}
