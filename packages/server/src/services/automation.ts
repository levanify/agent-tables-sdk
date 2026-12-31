import { Database } from '@agent-kit/database/effect'
import {
  type AppName,
  type Base,
  type Change,
  type Due,
  describeApps,
  due,
  endOf,
  type Answers as FormAnswers,
  find,
  hasScripts,
  headerName,
  idsFrom,
  isRefusal,
  type Json,
  needsRecord,
  type OpenForm,
  openForm,
  passesAll,
  recordId,
  request,
  type Script,
  type ScriptAnswer,
  submission,
  tryOut,
} from '@agent-tables/engine'
import { explain, strictly } from '@agent-tables/engine/schema'
import { Clock, Context, Effect, Layer, Result } from 'effect'
import { orNo, unlessNo } from '../data/as-values.ts'
import { type Fails, isRefused, orRefuse, refuse } from '../data/refusals.ts'
import { momentOf } from '../rules/moments.ts'
import type { Actor } from '../rules/people.ts'
import { isQuiet } from '../rules/quiet.ts'
import { notAllowed } from '../rules/sending.ts'
import { newId } from '../rules/tokens.ts'
import type { ConnectionInput, HookInput } from '../rules/work.ts'
import { type Alarm, makeAlarm } from './alarm.ts'
import { Bases, notAll, type OpenBase } from './bases.ts'
import { ChangeHooks, type ListedHook } from './change-hooks.ts'
import { Changes } from './changes.ts'
import { Connections } from './connections.ts'
import { Counts } from './counts.ts'
import { Going } from './going.ts'
import { Mailer } from './mail.ts'
import { Post } from './post.ts'
import { longestRun, Runner } from './runner.ts'
import { type Listed, Runs } from './runs.ts'
import { planOf, Schedules } from './schedules.ts'
import { answersFrom, Scripts } from './scripts.ts'
import { Sends } from './sends.ts'
import { Time } from './time.ts'
import { Webhooks } from './webhooks.ts'

const answersAMinute = 60,
  callsAMinute = 60,
  triesAMinute = 60
const mostPressed = 1_000,
  mostSecrets = 100
const tooManyTries = () => refuse('too_many', `Scripts of a base are tried at most ${triesAMinute} times a minute`)
const notToBuild = () => notAll('you cannot set up its workflows. Ask an owner')

const withoutSteps = (run: Listed): Listed => ({
  ...run,
  records: 0,
  problem: run.problem === null ? null : 'Something went wrong. An owner can see what',
  steps: [],
  waiting: 0,
})
export interface Secrets {
  readonly webhooks: readonly { readonly workflow: string; readonly created: string }[]
  readonly headers: readonly { readonly host: string; readonly name: string }[]
  readonly connections: readonly {
    readonly name: string
    readonly app: AppName
    readonly host: string
    readonly allowed: boolean
  }[]
}
/** A run that a change set off, and its ID in the database. */
interface Noted {
  readonly one: Due
  readonly noted: string
}
type Tried = Exclude<ReturnType<typeof tryOut>, { readonly refused: unknown }>

/** Runs workflows after changes, at set times, for webhooks and by hand, and takes in forms. */
export class Automation extends Context.Service<
  Automation,
  {
    /** The hosts that "send" steps may send to. */
    readonly sendTo: readonly string[]
    readonly canMail: boolean
    /** Text from an address on one of the hosts that may be sent to. */
    readonly readFrom: (base: string, url: string) => Effect.Effect<string, Fails>
    /** What workflows did. Somebody who does not see all of the base only learns when, not what or on how many records. */
    readonly runs: (actor: Actor, base: string) => Effect.Effect<readonly Listed[], Fails>
    /** Runs a workflow by hand, on records that somebody chose. */
    readonly press: (
      actor: Actor,
      base: string,
      key: string,
      records: readonly string[],
    ) => Effect.Effect<Partial<Listed>, Fails>
    /** What a workflow would do for one record, or with this JSON from a webhook. Nothing is saved or sent. */
    readonly tryOut: (
      actor: Actor,
      base: string,
      key: string,
      record: string | undefined,
      data: Json | undefined,
    ) => Effect.Effect<Tried, Fails>
    /** Runs scripts for a page that tries a workflow somebody has not saved yet. */
    readonly runScripts: (
      actor: Actor,
      base: string,
      scripts: readonly Script[],
    ) => Effect.Effect<{ readonly answers: readonly ScriptAnswer[] }, Fails>
    /** The address that sets a workflow off, with a new secret in it. Nobody can read it again. */
    readonly makeWebhook: (
      actor: Actor,
      base: string,
      key: string,
      origin: string,
    ) => Effect.Effect<{ readonly address: string }, Fails>
    /** Whether a call may come in. A wrong base, workflow or secret all get the same answer. */
    readonly opens: (base: string, workflow: string, secret: string) => Effect.Effect<void, Fails>
    /** The caller has checked the secret. */
    readonly call: (base: string, id: string, data: Json) => Effect.Effect<void, Fails>
    /** Keeps a header with a key or password for one host, or takes it away. */
    readonly setSecret: (
      actor: Actor,
      base: string,
      host: string,
      name: string,
      value: string | null,
    ) => Effect.Effect<void, Fails>
    /** Which webhooks have a secret, and which headers and connections are kept, without what is secret in them. */
    readonly secrets: (actor: Actor, base: string) => Effect.Effect<Secrets, Fails>
    /** Everything a workflow of this base can reach. */
    readonly reach: (
      actor: Actor,
      base: string,
    ) => Effect.Effect<
      {
        readonly connections: Secrets['connections']
        readonly secretHeaders: Secrets['headers']
        readonly sendTo: readonly string[]
        readonly canEmail: boolean
        readonly apps: ReturnType<typeof describeApps>
      },
      Fails
    >
    readonly setConnection: (actor: Actor, base: string, given: ConnectionInput) => Effect.Effect<void, Fails>
    readonly removeConnection: (actor: Actor, base: string, name: string) => Effect.Effect<void, Fails>
    /** Only for somebody who sees all of the base, as the reports hold every field and record. */
    readonly addChangeHook: (
      actor: Actor,
      base: string,
      asked: HookInput,
    ) => Effect.Effect<{ readonly hook: string; readonly secret: string }, Fails>
    readonly changeHooks: (
      actor: Actor,
      base: string,
    ) => Effect.Effect<{ readonly hooks: readonly ListedHook[] }, Fails>
    readonly removeChangeHook: (actor: Actor, base: string, hook: string) => Effect.Effect<void, Fails>
    /** The form for people without an account, unless it is closed. The caller checks the password, if it has one. */
    readonly form: (base: string, id: string) => Effect.Effect<OpenForm, Fails>
    /**
     * Anyone with the link can send a form, so each form takes only so many a minute. `refuses` is asked in the
     * transaction that saves the answer, once it is sure that the form is still open and has not had its last answer.
     */
    readonly submit: (
      base: string,
      id: string,
      answers: FormAnswers,
      refuses: (open: OpenForm) => Effect.Effect<void, Fails>,
    ) => Effect.Effect<void, Fails>
  }
>()('tables/Automation') {
  static readonly layer = Layer.effect(
    Automation,
    Effect.gen(function* () {
      const db = yield* Database,
        bases = yield* Bases,
        changes = yield* Changes,
        clock = yield* Clock.Clock,
        connections = yield* Connections,
        counts = yield* Counts,
        going = yield* Going,
        hooks = yield* ChangeHooks,
        post = yield* Post,
        { canMail } = yield* Mailer,
        runner = yield* Runner,
        runs = yield* Runs,
        schedules = yield* Schedules,
        scripts = yield* Scripts,
        sends = yield* Sends,
        time = yield* Time,
        webhooks = yield* Webhooks,
        { sendTo } = post

      /** What was sent, or a run with scripts, can be followed by something that is due. */
      const settled: Effect.Effect<void> = Effect.suspend(() => alarm.start)
      /** Runs it now. Whoever asked may leave: once it is saved, what it sends is on its way. */
      const runNow = (base: string, one: Due) =>
        Effect.uninterruptible(Effect.tap(runner.run(base, one, { settled }), () => settled))
      const runSchedule = Effect.fnUntraced(function* (base: string, id: string): Effect.fn.Return<void, Fails> {
        const { base: now } = yield* bases.whole(base),
          workflow = now.workflows[id]
        if (workflow === undefined || planOf(workflow) === undefined)
          return yield* changes.alone(base, () =>
            Effect.flatMap(bases.whole(base), (held) => schedules.follow(base, held.base)),
          )
        yield* runner.run(base, { workflow, records: [] }, { settled, claim: schedules.moveOn(base, workflow) })
      })
      /** Runs the schedules that are due and the runs that were forgotten, and starts what is to be sent. */
      const look = Effect.gen(function* () {
        for (const { base, workflow } of yield* schedules.due)
          yield* runSchedule(base, workflow).pipe(
            // One that was left out is in the list of the runs.
            Effect.catchIf(isRefused, () => Effect.void),
            Effect.ignoreCause({ log: 'Error', message: `The schedule of workflow ${workflow} could not run:` }),
          )
        yield* runner.takeUp(settled)
        yield* sends.start(settled)
        yield* hooks.start(settled)
      }).pipe(Effect.ignoreCause({ log: 'Error', message: 'Workflows could not be looked after:' }))
      const next = Effect.gen(function* () {
        const all = [yield* schedules.next, yield* sends.next, yield* hooks.next]
        return Math.min(...all.map((one) => one ?? Infinity))
      })
      const alarm: Alarm = yield* makeAlarm(look, next)

      /** Notes what a change sets off, in its transaction. Gives the runs, or nothing if nothing follows. */
      const note = Effect.fnUntraced(function* (base: string, change: Change, before: Base, after: Base) {
        const isPlanned = change.puts.some(({ at }) => at.startsWith('workflows/'))
        if (isPlanned) yield* schedules.follow(base, after)
        const isReported = yield* hooks.note(base, change, before, after)
        // What a workflow writes sets off nothing, so two of them cannot keep each other going.
        const found: Noted[] = []
        if (!isQuiet(change) && change.undoes === undefined)
          for (const one of due(before, after, change)) found.push({ one, noted: yield* runner.note(base, one) })
        return isPlanned || isReported || found.length > 0 ? found : undefined
      })
      const follow = Effect.fnUntraced(function* (base: string, found: readonly Noted[]) {
        // Whoever made the change hears nothing of a run that was left out.
        for (const { one, noted } of found)
          yield* Effect.catchIf(runner.run(base, one, { settled, noted }), isRefused, () => Effect.void)
        yield* found.length > 0 ? alarm.start : alarm.soon
      })
      changes.watch((base, change, before, after) =>
        Effect.map(note(base, change, before, after), (found) =>
          found === undefined ? undefined : follow(base, found),
        ),
      )
      // What was missed or still waits from before the server stopped.
      const callOff = yield* time.after(
        0,
        going
          .watch(Effect.andThen(runner.goOn(settled), alarm.look))
          .pipe(Effect.ignoreCause({ log: 'Error', message: 'Runs that waited:' })),
      )
      yield* Effect.addFinalizer(() => callOff)

      const answersOf = Effect.fnUntraced(function* (base: string, form: string) {
        const row = yield* db.one('SELECT count(*) AS sent FROM changes WHERE base = $1 AND by = $2', [
          ...[base, `form ${form}`],
        ])
        return Number(row?.sent ?? 0)
      })
      const form = Effect.fn('Automation.form')(function* (
        base: string,
        id: string,
      ): Effect.fn.Return<OpenForm, Fails> {
        const held = yield* bases.wholeOpen(base)
        if (held === undefined || !(yield* bases.mayBePublic(base)))
          return yield* refuse('not_there', 'This form is closed, or the link is wrong')
        const open = yield* orRefuse(openForm(held.base, id)),
          kept = held.base.forms[id]
        if (kept === undefined) return open
        const ended = endOf(kept, yield* answersOf(base, id), momentOf(yield* time.now))
        return ended === undefined ? open : yield* orRefuse(ended)
      })

      /** A base for somebody who sets up what workflows use. */
      const openToBuild = Effect.fnUntraced(function* (actor: Actor, base: string): Effect.fn.Return<OpenBase, Fails> {
        const open = yield* bases.open(actor, base, 'editor')
        return open.limited ? yield* notToBuild() : open
      })
      /**
       * Changes what workflows use, in a turn with the base, so that limits hold. What is refused comes out of the turn
       * as a value, because a failure would also take back what was noted of who asked.
       */
      const build = <A>(actor: Actor, base: string, change: (open: OpenBase) => Effect.Effect<A, Fails>) =>
        changes.alone(base, () => orNo(Effect.flatMap(openToBuild(actor, base), change))).pipe(Effect.flatMap(unlessNo))
      const secrets = Effect.fn('Automation.secrets')(function* (
        actor: Actor,
        base: string,
      ): Effect.fn.Return<Secrets, Fails> {
        const open = yield* bases.open(actor, base)
        if (open.limited) return { webhooks: [], headers: [], connections: [] }
        const kept = yield* connections.list(base)
        return {
          webhooks: yield* webhooks.list(base),
          headers: yield* sends.secrets(base),
          connections: kept.map((one) => ({ ...one, allowed: sendTo.includes(one.host) })),
        }
      })

      return Automation.of({
        ...{ sendTo, canMail, readFrom: sends.read, form, secrets },
        runs: Effect.fn('Automation.runs')(function* (actor, base) {
          const now = yield* bases.open(actor, base),
            all = yield* runs.list(base)
          return !now.limited
            ? all
            : all.flatMap((run) => (now.base.workflows[run.workflow] === undefined ? [] : [withoutSteps(run)]))
        }),
        press: Effect.fn('Automation.press')(function* (actor, base, key, records): Effect.fn.Return<
          Partial<Listed>,
          Fails
        > {
          const open = yield* bases.open(actor, base, 'editor'),
            now = open.base,
            workflow = yield* orRefuse(find('workflow', now.workflows, key))
          if (workflow.when !== 'pressed')
            return yield* refuse('invalid', `${workflow.name} runs by itself, not by hand`)
          if (!workflow.on) return yield* refuse('invalid', `${workflow.name} is off. Turn it on first`)
          const table = now.tables[workflow.table],
            chosen = [...new Set(records)]
          if (chosen.length === 0 && needsRecord(workflow))
            return yield* refuse('invalid', 'Choose at least one record')
          if (chosen.length > mostPressed) return yield* refuse('too_large', `Choose at most ${mostPressed} records`)
          for (const id of chosen) {
            const row = Result.isSuccess(strictly(recordId)(id)) ? table?.records[id] : undefined
            if (table === undefined || row === undefined)
              return yield* refuse(
                'not_there',
                `There is no record ${id} in ${table?.name ?? 'the table of this workflow'}`,
              )
            if (!passesAll(now, table, row, workflow.filter))
              return yield* refuse('invalid', `The record ${id} does not pass the rules of ${workflow.name}`)
          }
          const run = yield* runNow(base, { workflow, records: chosen })
          yield* run.finished
          const did = (yield* runs.list(base)).find(({ id }) => id === run.id)
          return did === undefined ? {} : open.limited ? withoutSteps(did) : did
        }),
        tryOut: Effect.fn('Automation.tryOut')(function* (actor, base, key, record, data): Effect.fn.Return<
          Tried,
          Fails
        > {
          const open = yield* bases.open(actor, base),
            workflow = yield* orRefuse(find('workflow', open.base.workflows, key))
          if (hasScripts(workflow) && (yield* counts.count(`tries ${base}`)) > triesAMinute)
            return yield* tooManyTries()
          const now = momentOf(yield* time.now),
            answers = answersFrom(scripts)
          for (;;) {
            const until = clock.currentTimeMillisUnsafe() + longestRun
            const tried = tryOut(
              open.base,
              workflow,
              { record, data },
              { now, isLate: () => clock.currentTimeMillisUnsafe() > until, answer: answers.answer },
            )
            if (isRefusal(tried)) return yield* orRefuse(tried)
            if (tried.wants === undefined) return tried
            yield* answers.find(tried.wants)
          }
        }),
        runScripts: Effect.fn('Automation.runScripts')(function* (actor, base, asked) {
          yield* openToBuild(actor, base)
          if ((yield* counts.count(`tries ${base}`)) > triesAMinute) return yield* tooManyTries()
          const answers = answersFrom(scripts)
          yield* answers.find(asked)
          return { answers: asked.map((script) => answers.answer(script) ?? { problem: 'It did not run' }) }
        }),
        makeWebhook: Effect.fn('Automation.makeWebhook')(function* (actor, base, key, origin) {
          const { base: now } = yield* openToBuild(actor, base),
            workflow = yield* orRefuse(find('workflow', now.workflows, key))
          if (workflow.when !== 'webhook')
            return yield* refuse('invalid', `${workflow.name} is not set off by a webhook`)
          const secret = yield* webhooks.make(base, workflow.id)
          return { address: `${origin}/v1/hooks/${base}/${workflow.id}/${secret}` }
        }),
        opens: Effect.fn('Automation.opens')(function* (base, workflow, secret): Effect.fn.Return<void, Fails> {
          if (!(yield* webhooks.opens(base, workflow, secret)))
            return yield* refuse('not_there', 'There is no such webhook, or its secret is wrong')
          if ((yield* counts.count(`webhook ${base}/${workflow}`)) > callsAMinute)
            return yield* refuse('too_many', `This webhook takes ${callsAMinute} calls a minute`)
        }),
        call: Effect.fn('Automation.call')(function* (base, id, data): Effect.fn.Return<void, Fails> {
          const workflow = (yield* bases.wholeOpen(base))?.base.workflows[id]
          if (workflow?.when !== 'webhook' || !workflow.on) return yield* refuse('not_there', 'This workflow is off')
          yield* runNow(base, { workflow, records: [], data })
        }),
        setSecret: (actor, base, host, name, value) =>
          build(
            actor,
            base,
            Effect.fnUntraced(function* (): Effect.fn.Return<void, Fails> {
              if (!sendTo.includes(host)) return yield* refuse('invalid', notAllowed(host))
              const read = strictly(headerName)(name)
              if (Result.isFailure(read))
                return yield* refuse('invalid', `${name}: ${explain(read.failure)[0]?.message}`)
              if (value !== null && !/^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(value))
                return yield* refuse('invalid', 'The value of a header is one line of plain letters, digits and signs')
              if (value !== null && (yield* sends.secrets(base)).length >= mostSecrets)
                return yield* refuse('too_large', `A base keeps at most ${mostSecrets} secret headers`)
              yield* sends.setSecret(base, host, name, value)
            }),
          ),
        reach: Effect.fn('Automation.reach')(function* (actor, base) {
          const { connections, headers } = yield* secrets(actor, base)
          return { connections, secretHeaders: headers, sendTo, canEmail: canMail, apps: describeApps() }
        }),
        setConnection: (actor, base, given) => build(actor, base, () => connections.set(base, given)),
        removeConnection: (actor, base, name) =>
          build(actor, base, () =>
            Effect.flatMap(connections.remove(base, name), (wasThere) =>
              wasThere ? Effect.void : refuse('not_there', `There is no connection called ${name} in this base`),
            ),
          ),
        addChangeHook: (actor, base, asked) => build(actor, base, (open) => hooks.add(actor, base, open.base, asked)),
        changeHooks: Effect.fn('Automation.changeHooks')(function* (actor, base) {
          const open = yield* bases.open(actor, base)
          return { hooks: open.limited ? [] : yield* hooks.list(base, open.base) }
        }),
        removeChangeHook: (actor, base, hook) => build(actor, base, () => hooks.remove(base, hook)),
        submit: Effect.fn('Automation.submit')(function* (base, id, answers, refuses): Effect.fn.Return<void, Fails> {
          const first = yield* form(base, id)
          yield* orRefuse(submission(first, answers))
          if ((yield* counts.count(`form ${base}/${id}`)) > answersAMinute)
            return yield* refuse('too_many', 'Many people are sending this form. Try again in a minute')
          const changeId = newId(''),
            by = `form ${id}`,
            byName = first.form.name,
            author = { by, byName, via: 'form', session: 'form' } as const
          yield* changes.write(author, base, { changeId, says: `Form: ${byName}` }, (held) =>
            Effect.gen(function* () {
              const open = yield* form(base, id)
              yield* refuses(open)
              const edit = yield* orRefuse(submission(open, answers)),
                now = momentOf(yield* time.now)
              return yield* orRefuse(
                request(held.base, [edit], { id: idsFrom(changeId), by, byName, isOwner: false, now }, 'editor'),
              )
            }),
          )
        }),
      })
    }),
  )
}
