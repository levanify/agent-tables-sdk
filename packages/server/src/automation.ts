/**
 * Only while the rest of the server moves: workflows with the methods that code with promises knows. A refusal is a
 * value there. Nothing new is written against this.
 */
import type { Sql } from '@agent-kit/database'
import { Database } from '@agent-kit/database/effect'
import type { OpenForm, Refusal } from '@agent-tables/engine'
import { Effect, Exit, Layer, type ManagedRuntime, Result, Scope } from 'effect'
import { orRefuse } from './data/refusals.ts'
import { type Core, runner } from './old-core.ts'
import { Automation as Service } from './services/automation.ts'
import { Going } from './services/going.ts'
import type { Mail } from './services/mail.ts'
import type { Time } from './services/time.ts'
import { workLayer } from './services/work.ts'

type Below = Core | Going | Time
type Given<K extends keyof Service['Service']> = Service['Service'][K] extends (...given: infer Args) => unknown
  ? Args
  : never

/** What code with promises notes along with a change finds the database in the fiber that makes the change. */
const goingForPromises = Layer.effect(
  Going,
  Effect.gen(function* () {
    const going = yield* Going,
      db = yield* Database
    return Going.of({ ...going, start: (what, work) => going.start(what, Effect.provideService(work, Database, db)) })
  }),
)
/** Starts it beside the core. What it follows is said to the core before this returns, so the order of these counts. */
export function automationOn<R extends Below>(
  runtime: ManagedRuntime.ManagedRuntime<R, never>,
  sendTo: readonly string[],
  mail?: Mail,
) {
  const core = runtime as unknown as ManagedRuntime.ManagedRuntime<Below, never>,
    run = runner<Below>(core),
    scope = Scope.makeUnsafe(),
    built = core.runPromise(Layer.buildWithScope(Layer.provide(workLayer({ sendTo, mail }), goingForPromises), scope))
  let isClosed = false
  const ask = async <A>(work: (one: Service['Service']) => Effect.Effect<A, unknown>, sql?: Sql) => {
    const context = await built
    return run(Effect.provideContext(Effect.flatMap(Service, work), context), sql)
  }
  const nothing = <A>(done: Promise<A | Refusal>) => done as Promise<Refusal | undefined>
  return {
    ...{ sendTo, canMail: mail !== undefined },
    readFrom: (...given: Given<'readFrom'>) => ask((one) => one.readFrom(...given)),
    runs: (...given: Given<'runs'>) => ask((one) => one.runs(...given)),
    press: (...given: Given<'press'>) => ask((one) => one.press(...given)),
    tryOut: (...given: Given<'tryOut'>) => ask((one) => one.tryOut(...given)),
    runScripts: (...given: Given<'runScripts'>) => ask((one) => one.runScripts(...given)),
    makeWebhook: (...given: Given<'makeWebhook'>) => ask((one) => one.makeWebhook(...given)),
    opens: (...given: Given<'opens'>) => nothing(ask((one) => one.opens(...given))),
    call: (...given: Given<'call'>) => nothing(ask((one) => one.call(...given))),
    setSecret: (...given: Given<'setSecret'>) => nothing(ask((one) => one.setSecret(...given))),
    secrets: (...given: Given<'secrets'>) => ask((one) => one.secrets(...given)),
    reach: (...given: Given<'reach'>) => ask((one) => one.reach(...given)),
    setConnection: (...given: Given<'setConnection'>) => nothing(ask((one) => one.setConnection(...given))),
    removeConnection: (...given: Given<'removeConnection'>) => nothing(ask((one) => one.removeConnection(...given))),
    addChangeHook: (...given: Given<'addChangeHook'>) => ask((one) => one.addChangeHook(...given)),
    changeHooks: (...given: Given<'changeHooks'>) => ask((one) => one.changeHooks(...given)),
    removeChangeHook: (...given: Given<'removeChangeHook'>) => nothing(ask((one) => one.removeChangeHook(...given))),
    form: (base: string, id: string, sql?: Sql) => ask((one) => one.form(base, id), sql),
    submit: (
      base: string,
      id: string,
      answers: Given<'submit'>[2],
      refuses: (sql: Sql, open: OpenForm) => Promise<Refusal | undefined>,
    ) =>
      nothing(
        ask(
          (one) =>
            Effect.flatMap(Database, (db) =>
              one.submit(base, id, answers, (open) =>
                // What it throws is no refusal, and comes out as it is.
                db
                  .withPromises(async (sql) => {
                    try {
                      return Result.succeed(await refuses(sql, open))
                    } catch (error) {
                      return Result.fail(error)
                    }
                  })
                  .pipe(
                    Effect.flatMap((no) =>
                      Result.isFailure(no)
                        ? Effect.die(no.failure)
                        : no.success === undefined
                          ? Effect.void
                          : Effect.asVoid(orRefuse(no.success)),
                    ),
                  ),
              ),
            ) as Effect.Effect<void, unknown>,
        ),
      ),
    close: (): void => {
      if (isClosed) return
      isClosed = true
      void core.runPromise(Scope.close(scope, Exit.void))
    },
  }
}
export type Automation = ReturnType<typeof automationOn>
