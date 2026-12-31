/**
 * Only while the server moves: the services that are still classes with promises, in the shape that they will have.
 * Each one gets a file of its own in `services/`, with the same name and the same methods, and then leaves this one.
 * The edges are written against these.
 */
import { AccessError } from '@agent-access/client'
import { AccessRefused, AccessUnreachable } from '@agent-access/client/effect'
import type { LiveEvent, Refusal } from '@agent-tables/engine'
import { Context, Effect, Layer, type ManagedRuntime, Queue, type Scope, Stream } from 'effect'
import type { AiFields as OldAiFields } from './ai.ts'
import type { Automation as OldAutomation } from './automation.ts'
import { type Fails, orRefuse } from './data/refusals.ts'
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
  >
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
interface Old {
  readonly automation: OldAutomation
  readonly inbox: OldInbox
  readonly forms: OldForms
  readonly syncs: OldSyncs
  readonly links: OldViewLinks
  readonly aiFields: OldAiFields
  readonly rooms: OldRooms
}
/** Lets the edges use the old classes as services. `runtime` is for the one callback that goes the other way. */
export function fromOld<R>(old: Old, runtime: ManagedRuntime.ManagedRuntime<R, never>) {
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
  const pick = ({ open, unlock, setPassword, passwords, search, addFile, submit, mostInFile }: Forms['Service']) => ({
    ...{ open, unlock, setPassword, passwords, search, addFile, submit, mostInFile },
  })
  return Layer.mergeAll(
    Layer.succeed(Automation, effects<Automation['Service']>(old.automation)),
    Layer.succeed(Inbox, effects<Inbox['Service']>(old.inbox)),
    Layer.succeed(Syncs, effects<Syncs['Service']>(old.syncs)),
    Layer.succeed(ViewLinks, effects<ViewLinks['Service']>(old.links)),
    Layer.succeed(AiFields, effects<AiFields['Service']>(old.aiFields)),
    Layer.succeed(Forms, {
      ...pick(effects<Forms['Service']>(old.forms)),
      ...{
        startUpload: (door: Door, field: string, length: number | undefined, visitor: string) =>
          Effect.acquireRelease(
            Effect.flatMap(
              asked(() => old.forms.startUpload(door, field, length, visitor)),
              (done) => orRefuse(done),
            ),
            (done) => Effect.sync(done),
          ).pipe(Effect.asVoid),
      },
    }),
    Layer.succeed(Rooms, {
      signedOut: (session) => Effect.sync(() => old.rooms.signedOut(session)),
      join: (who, actor, base, after) =>
        Stream.callback<LiveEvent>((queue) =>
          Effect.acquireRelease(
            Effect.promise(() =>
              old.rooms.join(
                { session: who.session, now: () => runtime.runPromise(who.now) },
                ...([actor as never, base, after] as const),
                (event) => {
                  Queue.offerUnsafe(queue, event)
                },
              ),
            ),
            (leave) => Effect.sync(leave),
          ),
        ).pipe(Stream.takeUntil(({ kind }) => kind === 'closed')),
    }),
  )
}
