import type { Sql } from '@agent-kit/database'
import {
  carryOut,
  type Due,
  hasScripts,
  idsFrom,
  isRefusal,
  type Refusal,
  refuse,
  type Script,
} from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Going } from './going.ts'
import { newId } from './rules/tokens.ts'
import type { Runs } from './runs.ts'
import { Answers, type Scripts } from './scripts.ts'
import type { Sends } from './sends.ts'
import type { Database } from './store.ts'
import { Queue } from './turns.ts'

const runsAMinute = 300
/** How long the steps of one run may hold up the server, in milliseconds. */
export const longestRun = 3_000
/** Runs of one base that wait for their scripts, and how often one is started again after the server stopped. */
const mostScriptRuns = 100,
  mostStarts = 3

/** Notes that whatever set the run off is taken care of. False if it was already, so that it does not run twice. */
type Claim = (sql: Sql) => Promise<boolean>
interface Claimed {
  readonly id: string
  readonly started: number
  readonly claim: Claim
  readonly answer?: Answers['answer']
}
interface Parts {
  readonly db: Database
  readonly bases: Bases
  readonly clock: Clock
  readonly going: Going
  readonly runs: Runs
  readonly sends: Sends
  readonly scripts: Scripts
}

/** Carries out the runs of workflows, each once, and notes what they did. */
export class Runner {
  readonly #parts: Parts
  /** Counts what happens in a minute. */
  readonly #count: (what: string) => number
  readonly #settled: () => void
  /** The runs with scripts of each base, one after another. */
  readonly #turns = new Queue()
  #isClosed = false
  constructor(parts: Parts, count: (what: string) => number, settled: () => void) {
    this.#parts = parts
    this.#count = count
    this.#settled = settled
  }
  close(): void {
    this.#isClosed = true
  }
  /** Takes up the runs that waited when the server stopped. */
  async goOn(): Promise<void> {
    for (const { id, base } of await this.#parts.db.all('SELECT id, base FROM script_runs ORDER BY nr'))
      void this.#afterOthers(String(base), String(id))
  }

  /**
   * Runs a workflow and saves what it did, what it still has to send and that it ran in one step, so a restart in
   * between neither loses nor repeats any of it. One with scripts goes on after this: `finished` waits for it.
   */
  async run(
    base: string,
    one: Due,
    claim: Claim = async () => true,
  ): Promise<{ readonly id: string; readonly finished: Promise<void> } | Refusal> {
    const { bases, clock, runs } = this.#parts,
      { workflow, records } = one,
      started = clock.now(),
      id = newId('n_')
    const leaveOut = async (sql: Sql, problem: string, isNoted: boolean): Promise<Refusal> => {
      if ((await claim(sql)) && isNoted)
        await runs.add(sql, base, { id, workflow: workflow.id, records: records.length, problem, steps: [] }, started)
      return refuse('too_many', problem)
    }
    const count = this.#count(`runs ${base}`)
    if (count > runsAMinute)
      return bases.alone(base, ({ sql }) =>
        leaveOut(
          sql,
          `Workflows of this base run at most ${runsAMinute} times a minute. This one and those after it were left out`,
          count === runsAMinute + 1,
        ),
      )
    if (!hasScripts(workflow)) {
      await this.#carryOut(base, one, { id, started, claim })
      return { id, finished: Promise.resolve() }
    }
    const no = await bases.alone(base, async ({ sql }) => {
      const waiting = Number(
        (await sql.one('SELECT count(*) AS count FROM script_runs WHERE base = $1', [base]))?.count,
      )
      if (waiting >= mostScriptRuns)
        return leaveOut(sql, `${waiting} runs with scripts are waiting already, so this one was left out`, true)
      if (await claim(sql))
        await sql.run('INSERT INTO script_runs VALUES ($1, $2, $3, $4, 0)', [id, base, JSON.stringify(one), started])
      return undefined
    })
    return no ?? { id, finished: this.#afterOthers(base, id) }
  }
  /**
   * Carries out one run, unless there are scripts to run first: then nothing happens, and it gives those. Without
   * `answer`, there are none.
   */
  async #carryOut(
    base: string,
    { workflow, ...one }: Due,
    { id, started, claim, answer }: Claimed,
  ): Promise<readonly Script[] | undefined> {
    const { bases, runs, sends } = this.#parts,
      about = { id, workflow: workflow.id, records: one.records.length }
    try {
      return await bases.alone(base, async ({ sql, write }) => {
        const now = (await bases.wholeOpen(base, sql))?.base,
          rows = now?.tables[workflow.table]?.records ?? {},
          // They may have been deleted while this waited.
          records = one.records.filter((record) => rows[record] !== undefined)
        if (now === undefined || (one.records.length > 0 && records.length === 0)) {
          if ((await claim(sql)) && now !== undefined)
            await runs.add(
              sql,
              base,
              { ...about, problem: 'The records were deleted before it ran', steps: [] },
              started,
            )
          return undefined
        }
        const until = performance.now() + longestRun,
          by = `workflow ${workflow.id}`,
          author = { by, byName: workflow.name, via: 'workflow', session: 'workflow' } as const
        const context = {
          id: idsFrom(id),
          by,
          byName: workflow.name,
          isOwner: false,
          now: new Date(started).toISOString(),
        }
        const done = carryOut(now, { ...one, workflow, records }, context, {
          isLate: () => performance.now() > until,
          ...(answer === undefined ? {} : { answer }),
        })
        if (done.wants !== undefined) return done.wants
        if (!(await claim(sql))) return undefined
        const problem = done.problem ?? (await sends.tooMany(sql, base, done.sends)),
          messages = problem === undefined ? done.sends : []
        await runs.add(
          sql,
          base,
          { ...about, problem, steps: done.steps },
          started,
          messages.map(({ step }) => step),
        )
        await sends.add(sql, base, workflow.id, id, messages)
        if (problem !== undefined || done.puts.length === 0) return undefined
        const says = `Workflow: ${workflow.name}`,
          written = await write(author, { changeId: id, says }, () => done)
        if (!isRefusal(written)) return undefined
        await sends.drop(sql, id)
        await runs.fail(sql, id, written.message)
        return undefined
      })
    } catch (error) {
      console.error(`Workflow ${workflow.id} failed:`, error)
      await bases.alone(base, async ({ sql }) => {
        if (await claim(sql))
          await runs.add(sql, base, { ...about, problem: 'Something went wrong on the server', steps: [] }, started)
      })
      return undefined
    }
  }
  /**
   * Runs with scripts wait in the database and take turns, one base at a time. The scripts run in a thread of their
   * own while the server goes on, and then the run starts over with what they gave. It sees the base as it is then.
   */
  #afterOthers(base: string, id: string): Promise<void> {
    const mine = this.#turns
      .add(base, () => this.#runScripts(base, id))
      .catch((error: unknown) => console.error(`Run ${id} could not be finished:`, error))
      .then(() => {
        if (!this.#isClosed) this.#settled()
      })
    return this.#parts.going.watch(mine)
  }
  async #runScripts(base: string, id: string): Promise<void> {
    if (this.#isClosed) return
    const { db, bases, runs, scripts } = this.#parts,
      row = await db.one('UPDATE script_runs SET tries = tries + 1 WHERE id = $1 RETURNING due, started, tries', [id])
    if (row === undefined) return
    const due = JSON.parse(String(row.due)) as Due,
      { workflow, records } = due,
      started = Number(row.started),
      claim: Claim = async (sql) => (await sql.run('DELETE FROM script_runs WHERE id = $1', [id])) > 0
    if (Number(row.tries) > mostStarts)
      return bases.alone(base, async ({ sql }) => {
        const problem = 'The server stopped each time while this ran'
        if (await claim(sql))
          await runs.add(sql, base, { id, workflow: workflow.id, records: records.length, problem, steps: [] }, started)
      })
    const answers = new Answers(scripts)
    for (;;) {
      const wants = await this.#carryOut(base, due, { id, started, claim, answer: answers.answer })
      if (wants === undefined) return
      await answers.find(wants)
      if (this.#isClosed) return
    }
  }
}
