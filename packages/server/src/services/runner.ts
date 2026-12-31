import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { makeLanes } from '@agent-kit/product/effect'
import { carryOut, type Due, hasScripts, idsFrom, type Script } from '@agent-tables/engine'
import { Clock, Context, Deferred, Effect, Exit, Layer, Result } from 'effect'
import { type Fails, isRefused, refuse } from '../data/refusals.ts'
import { fromJson } from '../data/stored.ts'
import { momentOf } from '../rules/moments.ts'
import { newId } from '../rules/tokens.ts'
import { Bases } from './bases.ts'
import { Changes } from './changes.ts'
import { Counts } from './counts.ts'
import { Going } from './going.ts'
import { Runs } from './runs.ts'
import { type Answers, answersFrom, Scripts } from './scripts.ts'
import { Sends } from './sends.ts'
import { Time } from './time.ts'

const runsAMinute = 300
/** How long the steps of one run may hold up the server, in milliseconds. */
export const longestRun = 3_000
/** Runs of one base that wait for their scripts, and how often one is started again after the server stopped. */
const mostScriptRuns = 100,
  mostStarts = 3
/** After this time, in milliseconds, a run that nobody has in hand was forgotten: when it was saved, nobody heard of it. */
const overdue = 60_000

/** Notes that whatever set the run off is taken care of. False if it was already, so that it does not run twice. */
export type Claim = Effect.Effect<boolean, Fails>
interface Claimed {
  readonly id: string
  readonly started: number
  readonly claim: Claim
  readonly answer?: Answers['answer']
}
export interface Begun {
  readonly id: string
  /** Waits until it is over. */
  readonly finished: Effect.Effect<void>
}

/** Carries out the runs of workflows, each once, and notes what they did. `settled` follows each run with scripts. */
export class Runner extends Context.Service<
  Runner,
  {
    /**
     * Notes a run in the transaction of the change that sets it off, and gives its ID for `run`. If the server stops
     * before it ran, or never hears that the change was saved, `goOn` or `takeUp` does it.
     */
    readonly note: (base: string, one: Due) => Effect.Effect<string, DatabaseError>
    /** Takes up the runs that waited when the server stopped. */
    readonly goOn: (settled: Effect.Effect<void>) => Effect.Effect<void, Fails>
    /** Takes up the runs that wait for longer than a minute and that nobody has in hand. */
    readonly takeUp: (settled: Effect.Effect<void>) => Effect.Effect<void, Fails>
    /**
     * Runs a workflow and saves what it did, what it still has to send and that it ran in one step, so a restart in
     * between neither loses nor repeats any of it. One with scripts goes on after this: `finished` waits for it. The
     * claim is made in the transaction that notes what it did, also of one that is left out. One that `note` knows is
     * claimed by its ID.
     */
    readonly run: (
      base: string,
      one: Due,
      more: { readonly settled: Effect.Effect<void>; readonly claim?: Claim; readonly noted?: string },
    ) => Effect.Effect<Begun, Fails>
  }
>()('tables/Runner') {
  static readonly layer = Layer.effect(
    Runner,
    Effect.gen(function* () {
      const db = yield* Database,
        bases = yield* Bases,
        changes = yield* Changes,
        clock = yield* Clock.Clock,
        counts = yield* Counts,
        going = yield* Going,
        runs = yield* Runs,
        scripts = yield* Scripts,
        sends = yield* Sends,
        time = yield* Time,
        // The runs with scripts of each base, one after another.
        lanes = makeLanes<string>(),
        /** Until when nobody else takes up a run: as long as it is in hand here, and a while after it went wrong. */
        inHand = new Map<string, number>()
      let isClosed = false
      const put = Effect.fnUntraced(function* (base: string, id: string, one: Due, started: number) {
        yield* db.run('INSERT INTO script_runs VALUES ($1, $2, $3, $4, 0)', [id, base, JSON.stringify(one), started])
      })
      /** Takes a run that waits in the database. Only one can, also of several servers. */
      const taken = (id: string): Claim =>
        Effect.map(db.run('DELETE FROM script_runs WHERE id = $1', [id]), (count) => count > 0)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          isClosed = true
        }),
      )

      /**
       * Carries out one run, unless there are scripts to run first: then nothing happens, and it gives those. Without
       * `answer`, there are none.
       */
      const carryOutNow = (
        base: string,
        { workflow, ...one }: Due,
        { id, started, claim, answer }: Claimed,
      ): Effect.Effect<readonly Script[] | undefined, Fails> => {
        const about = { id, workflow: workflow.id, records: one.records.length }
        const all = changes.alone(base, ({ write }) =>
          Effect.gen(function* (): Effect.gen.Return<readonly Script[] | undefined, Fails> {
            const now = (yield* bases.wholeOpen(base))?.base,
              rows = now?.tables[workflow.table]?.records ?? {},
              // They may have been deleted while this waited.
              records = one.records.filter((record) => rows[record] !== undefined)
            if (now === undefined || (one.records.length > 0 && records.length === 0)) {
              const problem = 'The records were deleted before it ran'
              if ((yield* claim) && now !== undefined) yield* runs.add(base, { ...about, problem, steps: [] }, started)
              return undefined
            }
            const until = clock.currentTimeMillisUnsafe() + longestRun,
              by = `workflow ${workflow.id}`,
              author = { by, byName: workflow.name, via: 'workflow', session: 'workflow' } as const,
              context = { id: idsFrom(id), by, byName: workflow.name, isOwner: false, now: momentOf(started) }
            const done = carryOut(now, { ...one, workflow, records }, context, {
              isLate: () => clock.currentTimeMillisUnsafe() > until,
              ...(answer === undefined ? {} : { answer }),
            })
            if (done.wants !== undefined) return done.wants
            if (!(yield* claim)) return undefined
            const problem = done.problem ?? (yield* sends.tooMany(base, done.sends)),
              messages = problem === undefined ? done.sends : []
            yield* runs.add(
              base,
              { ...about, problem, steps: done.steps },
              started,
              messages.map(({ step }) => step),
            )
            yield* sends.add(base, workflow.id, id, messages)
            if (problem !== undefined || done.puts.length === 0) return undefined
            // The run stays noted when its change is refused, so that is no failure here. Nothing of the change stays.
            const written = yield* Effect.result(
              db.transaction(
                write(author, { changeId: id, says: `Workflow: ${workflow.name}` }, () => Effect.succeed(done)),
              ),
            )
            if (Result.isSuccess(written)) return undefined
            if (!isRefused(written.failure)) return yield* Effect.fail(written.failure)
            yield* sends.drop(id)
            yield* runs.fail(id, written.failure.message)
            return undefined
          }),
        )
        const noted = changes.alone(base, () =>
          Effect.gen(function* () {
            if (yield* claim)
              yield* runs.add(base, { ...about, problem: 'Something went wrong on the server', steps: [] }, started)
          }),
        )
        return Effect.gen(function* () {
          // Whatever went wrong, also a mistake of ours, the run is over and says so.
          const done = yield* Effect.exit(all)
          if (Exit.isSuccess(done)) return done.value
          yield* Effect.logError(`Workflow ${workflow.id} failed:`, done.cause)
          yield* noted
          return undefined
        })
      }
      const runScripts = Effect.fnUntraced(function* (base: string, id: string) {
        if (isClosed) return
        const row = yield* db.one(
          'UPDATE script_runs SET tries = tries + 1 WHERE id = $1 RETURNING due, started, tries',
          [id],
        )
        if (row === undefined) return
        const due = fromJson(String(row.due)) as Due,
          { workflow, records } = due,
          started = Number(row.started),
          claim = taken(id)
        if (Number(row.tries) > mostStarts)
          return yield* changes.alone(base, () =>
            Effect.gen(function* () {
              const problem = 'The server stopped each time while this ran',
                about = { id, workflow: workflow.id, records: records.length }
              if (yield* claim) yield* runs.add(base, { ...about, problem, steps: [] }, started)
            }),
          )
        const answers = answersFrom(scripts)
        for (;;) {
          const wants = yield* carryOutNow(base, due, { id, started, claim, answer: answers.answer })
          if (wants === undefined) return
          yield* answers.find(wants)
          // What they gave may only be that the server is stopping. The run waits for the next start.
          if (isClosed) return
        }
      })
      /**
       * Runs with scripts, and those that the server did not come to, wait in the database and take turns, one base at
       * a time. The scripts run in a thread of their own while the server goes on, and then the run starts over with
       * what they gave. It sees the base as it is then. Nobody has to wait for it.
       */
      const afterOthers = Effect.fnUntraced(function* (base: string, id: string, settled: Effect.Effect<void>) {
        const over = Deferred.makeUnsafe<void>()
        inHand.set(id, Infinity)
        const mine = lanes.in(base, runScripts(base, id)).pipe(
          Effect.tap(Effect.sync(() => inHand.delete(id))),
          Effect.tapCause(() => Effect.map(time.now, (now) => inHand.set(id, now + overdue))),
          Effect.ignoreCause({ log: 'Error', message: `Run ${id} could not be finished:` }),
          Effect.andThen(Effect.suspend(() => (isClosed ? Effect.void : settled))),
          Effect.ensuring(Deferred.succeed(over, undefined)),
        )
        yield* going.start(`Run ${id}`, mine)
        return { id, finished: Deferred.await(over) }
      })

      const takeUp = Effect.fnUntraced(function* (settled: Effect.Effect<void>, notedBefore: number) {
        const waiting = yield* db.all<{ id: string; base: string }>(
            'SELECT id, base FROM script_runs WHERE started < $1 ORDER BY nr',
            [notedBefore],
          ),
          now = yield* time.now
        for (const { id, base } of waiting) if ((inHand.get(id) ?? 0) <= now) yield* afterOthers(base, id, settled)
      })

      return Runner.of({
        note: Effect.fn('Runner.note')(function* (base, one) {
          const id = newId('n_')
          yield* put(base, id, one, yield* time.now)
          return id
        }),
        goOn: (settled) => takeUp(settled, Number.MAX_SAFE_INTEGER),
        takeUp: (settled) => Effect.flatMap(time.now, (now) => takeUp(settled, now - overdue)),
        run: Effect.fn('Runner.run')(function* (
          base,
          one,
          { settled, noted, claim = noted === undefined ? Effect.succeed(true) : taken(noted) },
        ): Effect.fn.Return<Begun, Fails> {
          const { workflow, records } = one,
            started = yield* time.now,
            id = noted ?? newId('n_')
          /** Gives the problem as a value: as a failure it would take back the claim and the note with it. */
          const leaveOut = Effect.fnUntraced(function* (problem: string, isNoted: boolean) {
            if ((yield* claim) && isNoted)
              yield* runs.add(base, { id, workflow: workflow.id, records: records.length, problem, steps: [] }, started)
            return problem
          })
          const count = yield* counts.count(`runs ${base}`)
          if (count > runsAMinute) {
            const problem = `Workflows of this base run at most ${runsAMinute} times a minute. This one and those after it were left out`
            return yield* refuse(
              'too_many',
              yield* changes.alone(base, () => leaveOut(problem, count === runsAMinute + 1)),
            )
          }
          if (!hasScripts(workflow)) {
            yield* carryOutNow(base, one, { id, started, claim })
            return { id, finished: Effect.void }
          }
          const take = Effect.gen(function* (): Effect.gen.Return<Begun, Fails> {
            const problem = yield* changes.alone(base, () =>
              Effect.gen(function* () {
                // Those that came before it, if it waits there itself.
                const row = yield* db.one(
                    `SELECT count(*) AS count FROM script_runs WHERE base = $1
                     AND NOT EXISTS (SELECT 1 FROM script_runs mine WHERE mine.id = $2 AND mine.nr <= script_runs.nr)`,
                    [base, id],
                  ),
                  waiting = Number(row?.count)
                if (waiting >= mostScriptRuns)
                  return yield* leaveOut(
                    `${waiting} runs with scripts are waiting already, so this one was left out`,
                    true,
                  )
                // One that is noted keeps its place, and is claimed when it is over.
                if (noted === undefined && (yield* claim)) yield* put(base, id, one, started)
                return undefined
              }),
            )
            if (problem !== undefined) return yield* refuse('too_many', problem)
            return yield* afterOthers(base, id, settled)
          })
          // Whoever asked may be gone by now. Once it is in the database, it runs.
          return yield* Effect.uninterruptible(take)
        }),
      })
    }),
  )
}
