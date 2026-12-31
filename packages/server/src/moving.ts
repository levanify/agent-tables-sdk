/**
 * Only while the server moves: the services that are still classes with promises, in the shape that they will have.
 * Each one gets a file of its own in `services/`, with the same name and the same methods, and then leaves this one.
 * The edges are written against these.
 */
import { AccessError } from '@agent-access/client'
import { AccessRefused, AccessUnreachable } from '@agent-access/client/effect'
import type { Transaction } from '@agent-kit/database'
import { Database } from '@agent-kit/database/effect'
import { type Answers as FormAnswers, type LiveEvent, type OpenForm, type Refusal, refuse } from '@agent-tables/engine'
import { Context, Effect, Layer, Queue, Result, type Scope, Stream } from 'effect'
import type { AiFields as OldAiFields } from './ai.ts'
import type { Automation as OldAutomation } from './automation.ts'
import { type Fails, isRefused, orRefuse } from './data/refusals.ts'
import type { Door, Forms as OldForms } from './forms.ts'
import type { Inbox as OldInbox } from './inbox.ts'
import type { Rooms as OldRooms } from './live.ts'
import type { Actor } from './rules/people.ts'
import type { Syncs as OldSyncs } from './syncs.ts'
import type { ViewLinks as OldViewLinks } from './view-links.ts'

type Moved<O, K extends keyof O> = {
  readonly [P in K]: O[P] extends (...given: infer Args) => infer R
    ? (...given: Args) => Effect.Effect<Exclude<Awaited<R>, Refusal>, Fails>
    : O[P]
}
export class Automation extends Context.Service<
  Automation,
  Moved<
    OldAutomation,
    | (
        | 'sendTo'
        | 'canMail'
        | 'readFrom'
        | 'runs'
        | 'press'
        | 'tryOut'
        | 'runScripts'
        | 'makeWebhook'
        | 'opens'
        | 'call'
      )
    | ('setSecret' | 'secrets' | 'reach' | 'setConnection' | 'removeConnection')
    | ('addChangeHook' | 'changeHooks' | 'removeChangeHook')
  > & {
    /** The form for people without an account, unless it is closed. */
    readonly form: (base: string, id: string) => Effect.Effect<OpenForm, Fails>
    /** `refuses` is asked in the transaction that saves the answer, once it is sure that the form is still open. */
    readonly submit: (
      base: string,
      id: string,
      answers: FormAnswers,
      refuses: (open: OpenForm) => Effect.Effect<void, Fails>,
    ) => Effect.Effect<void, Fails>
  }
>()('tables/Automation') {}
export class Inbox extends Context.Service<
  Inbox,
  Moved<OldInbox, 'list' | 'read' | 'settings' | 'change' | 'watched' | 'watch' | 'sendsMail'>
>()('tables/Inbox') {}
export class Forms extends Context.Service<
  Forms,
  Moved<OldForms, 'open' | 'unlock' | 'setPassword' | 'passwords' | 'search' | 'addFile' | 'submit' | 'mostInFile'> & {
    /** Before anything of a file is read. It counts as on its way until the scope ends. */
    readonly startUpload: (
      door: Door,
      field: string,
      length: number | undefined,
      visitor: string,
    ) => Effect.Effect<void, Fails, Scope.Scope>
  }
>()('tables/Forms') {}
export class Syncs extends Context.Service<
  Syncs,
  Moved<OldSyncs, 'list' | 'choices' | 'add' | 'change' | 'updateNow'>
>()('tables/Syncs') {}
/** The content of a file comes from `Files.content`, with what `file` gives. */
export class ViewLinks extends Context.Service<
  ViewLinks,
  Moved<OldViewLinks, 'list' | 'add' | 'change' | 'remove' | 'read' | 'open' | 'csv' | 'file'>
>()('tables/ViewLinks') {}
export class AiFields extends Context.Service<AiFields, Moved<OldAiFields, 'run' | 'cancel' | 'state'>>()(
  'tables/AiFields',
) {}
/** Asks who sent the request that opened a line. Nobody, once they have signed out or their account has ended. */
export interface Who {
  /** The same for all windows of one browser. */
  readonly session: string
  readonly now: Effect.Effect<Actor | undefined, Fails>
}
export class Rooms extends Context.Service<
  Rooms,
  {
    /**
     * What was missed since that revision, then everything that follows. It ends after an event of the kind "closed",
     * and who stops reading leaves.
     */
    readonly join: (who: Who, actor: Actor, base: string, after: number) => Stream.Stream<LiveEvent, Fails>
    /** Ends all lines of a browser that signs out. */
    readonly signedOut: (session: string) => Effect.Effect<void>
  }
>()('tables/Rooms') {}

/** What Agent Access refuses is an error, and all else that is thrown a defect. */
const asked = <A>(work: () => Promise<A>): Effect.Effect<A, Fails> =>
  Effect.catchDefect(Effect.promise(work), (error) =>
    !(error instanceof AccessError)
      ? Effect.die(error)
      : Effect.fail(
          error.code === 'upstream'
            ? new AccessUnreachable({ message: error.message })
            : new AccessRefused({ code: error.code, message: error.message }),
        ),
  )
const effects = <S extends object>(one: object): S =>
  new Proxy(one, {
    get: (target, name) => {
      const part = Reflect.get(target, name, target)
      return typeof part !== 'function'
        ? part
        : (...given: readonly unknown[]) =>
            Effect.flatMap(
              asked(async () => part.apply(target, given)),
              (done) => orRefuse(done),
            )
    },
  }) as S
/** Work that calls back gets a database that promises share, so that both are in one transaction. */
export const automationFrom = (old: OldAutomation) =>
  Layer.effect(
    Automation,
    Effect.map(Database, (db) => {
      const { form, ...rest } = pick(effects<Automation['Service']>(old))
      return {
        ...rest,
        form,
        submit: (base, id, answers, refuses) =>
          Effect.flatMap(
            asked(() =>
              old.submit(base, id, answers, async (sql, open) => {
                const no = await Effect.runPromise(Effect.result(db.join(sql as Transaction, refuses(open))))
                if (Result.isSuccess(no)) return undefined
                if (isRefused(no.failure)) return refuse(no.failure.code as Refusal['refused'], no.failure.message)
                throw no.failure
              }),
            ),
            (done) => (done === undefined ? Effect.void : Effect.asVoid(orRefuse(done))),
          ),
      }
    }),
  )
/** A proxy cannot be spread, so each part is named. */
const pick = (one: Automation['Service']): Omit<Automation['Service'], 'submit'> => ({
  ...{ sendTo: one.sendTo, canMail: one.canMail, readFrom: one.readFrom, runs: one.runs, press: one.press },
  ...{ tryOut: one.tryOut, runScripts: one.runScripts, makeWebhook: one.makeWebhook, opens: one.opens },
  ...{ call: one.call, setSecret: one.setSecret, secrets: one.secrets, reach: one.reach },
  ...{ setConnection: one.setConnection, removeConnection: one.removeConnection, form: one.form },
  ...{ addChangeHook: one.addChangeHook, changeHooks: one.changeHooks, removeChangeHook: one.removeChangeHook },
})
export const inboxFrom = (old: OldInbox) => Layer.succeed(Inbox, effects<Inbox['Service']>(old))
export const syncsFrom = (old: OldSyncs) => Layer.succeed(Syncs, effects<Syncs['Service']>(old))
export const viewLinksFrom = (old: OldViewLinks) => Layer.succeed(ViewLinks, effects<ViewLinks['Service']>(old))
export const aiFieldsFrom = (old: OldAiFields) => Layer.succeed(AiFields, effects<AiFields['Service']>(old))
export function formsFrom(old: OldForms) {
  const one = effects<Forms['Service']>(old)
  return Layer.succeed(Forms, {
    ...{ open: one.open, unlock: one.unlock, setPassword: one.setPassword, passwords: one.passwords },
    ...{ search: one.search, addFile: one.addFile, submit: one.submit, mostInFile: old.mostInFile },
    startUpload: (door, field, length, visitor) =>
      Effect.acquireRelease(
        Effect.flatMap(
          asked(() => old.startUpload(door, field, length, visitor)),
          (done) => orRefuse(done),
        ),
        (done) => Effect.sync(done),
      ).pipe(Effect.asVoid),
  })
}
export const roomsFrom = (old: OldRooms) =>
  Layer.succeed(Rooms, {
    signedOut: (session) => Effect.sync(() => old.signedOut(session)),
    join: (who, actor, base, after) =>
      Stream.callback<LiveEvent, Fails>((queue) =>
        Effect.acquireRelease(
          asked(() =>
            old.join(
              { session: who.session, now: () => Effect.runPromise(who.now) },
              ...([actor, base, after] as const),
              (event) => {
                Queue.offerUnsafe(queue, event)
              },
            ),
          ),
          (leave) => Effect.sync(leave),
        ),
      ).pipe(Stream.takeUntil(({ kind }) => kind === 'closed')),
  })
