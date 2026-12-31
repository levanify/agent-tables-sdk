import type { LiveEvent, PersonHere, Role } from '@agent-tables/engine'
import { Context, type Duration, Effect, Exit, Layer, Queue, type Scope, Stream } from 'effect'
import { isNo, orNo } from '../data/as-values.ts'
import type { Fails } from '../data/refusals.ts'
import type { Actor } from '../rules/people.ts'
import { newId } from '../rules/tokens.ts'
import { Bases } from './bases.ts'
import { Changes } from './changes.ts'
import { Crowd } from './crowd.ts'
import { Going } from './going.ts'
import { Inbox } from './inbox.ts'

/** Asks who sent the request that opened a line. Nobody, once they have signed out or their account has ended. */
export interface Who {
  /** The same for all windows of one browser. */
  readonly session: string
  readonly now: Effect.Effect<Actor | undefined, Fails>
}
interface Guest {
  readonly base: string
  readonly who: Who
  /** Who this is, as we last heard. */
  actor: Actor
  /** What their window was told that they may do. */
  role: Role
  readonly here: PersonHere
  readonly line: Queue.Enqueue<LiveEvent>
}
type Why = Extract<LiveEvent, { kind: 'closed' }>['why']

/** How often everybody on a line is asked for again. Who left an organization is out within this and a minute. */
const usualCheck: Duration.Input = '10 seconds'

/** Who has which base open, and what each of them is told. */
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
    /** Tells everybody who has this base open. */
    readonly tell: (base: string, event: LiveEvent) => Effect.Effect<void, Fails>
  }
>()('tables/Rooms') {
  static readonly layer = ({ checkEvery = usualCheck }: { readonly checkEvery?: Duration.Input | undefined } = {}) =>
    Layer.effect(
      Rooms,
      Effect.gen(function* () {
        const bases = yield* Bases,
          changes = yield* Changes,
          crowd = yield* Crowd,
          going = yield* Going,
          inbox = yield* Inbox,
          guests = new Map<string, Guest>()

        const on = (base: string): readonly Guest[] => [...guests.values()].filter((guest) => guest.base === base)
        const send = ({ line }: Guest, event: LiveEvent): void => void Queue.offerUnsafe(line, event)
        const tellWho = (base: string): void => {
          const people = [...new Map(on(base).map(({ here }) => [here.id, here])).values()]
          for (const guest of on(base)) send(guest, { kind: 'people', people })
        }
        const end = (guest: Guest, why: Why): void => {
          for (const [connection, one] of guests) if (one === guest) guests.delete(connection)
          send(guest, { kind: 'closed', why })
          tellWho(guest.base)
        }
        const sendWatching = Effect.fnUntraced(function* (guest: Guest) {
          const records = yield* inbox.watched(guest.actor, guest.base)
          send(guest, { kind: 'watching', records: [...records] })
        })
        /**
         * Those who may still have the base. Asked before anything is sent, so a line that should have ended carries
         * nothing more. Tells whoever may do something else now, or all of them.
         */
        const admitted = Effect.fnUntraced(function* (
          base: string,
          wanted: readonly Guest[],
          all = false,
        ): Effect.fn.Return<readonly Guest[], Fails> {
          if (wanted.length === 0) return []
          const roles = yield* crowd.enterAll(
            base,
            wanted.map(({ actor }) => actor.identity),
          )
          const isNew = wanted.filter((guest, at) => roles[at] !== undefined && roles[at] !== guest.role),
            about = all || isNew.length > 0 ? yield* bases.about(base) : undefined,
            isHere = new Set(guests.values())
          const those = wanted.filter((guest, at) => {
            const role = roles[at]
            // Their line may have ended while we asked.
            if (!isHere.has(guest)) return false
            if (role === undefined) {
              end(guest, 'no_access')
              return false
            }
            guest.role = role
            if (about !== undefined && (all || isNew.includes(guest))) send(guest, about(role))
            return true
          })
          for (const guest of those) if (isNew.includes(guest)) yield* sendWatching(guest)
          return those
        })
        /** Asks again who everybody is, and ends the line of whoever has signed out or lost the base. */
        const check = Effect.gen(function* () {
          yield* Effect.forEach(
            [...guests.values()],
            (guest) =>
              Effect.map(Effect.exit(guest.who.now), (given) => {
                // Whoever cannot be asked for in time is treated as gone. Their page tries again by itself.
                const actor = Exit.isSuccess(given) ? given.value : undefined
                if (actor === undefined || actor.person.id !== guest.here.id) end(guest, 'signed_out')
                else guest.actor = actor
              }),
            { concurrency: 'unbounded', discard: true },
          )
          for (const base of new Set([...guests.values()].map((guest) => guest.base)))
            yield* changes
              .between(
                base,
                Effect.suspend(() => admitted(base, on(base))),
              )
              .pipe(
                Effect.andThen(crowd.load(base)),
                Effect.ignoreCause({ log: 'Error', message: 'Asking who can open a base failed:' }),
              )
        })
        yield* going
          .start('Asking who is still here', check)
          .pipe(Effect.delay(checkEvery), Effect.forever, Effect.forkScoped)
        yield* Effect.addFinalizer(() => Effect.sync(() => guests.clear()))

        inbox.listen(
          Effect.fnUntraced(function* (person, event, base) {
            const theirs = [...guests.values()].filter(
              (guest) => guest.here.id === person && (base === undefined || guest.base === base),
            )
            for (const place of new Set(theirs.map((guest) => guest.base)))
              for (const guest of yield* admitted(
                place,
                theirs.filter((guest) => guest.base === place),
              ))
                send(guest, event)
          }),
        )
        changes.listen(
          Effect.fnUntraced(function* (base, happened) {
            if (on(base).length === 0) return
            if (happened.kind === 'deleted') {
              for (const guest of on(base)) end(guest, 'deleted')
              return
            }
            const there = yield* admitted(base, on(base), happened.kind === 'renamed')
            if (happened.kind !== 'changed') return
            const anew: Guest[] = []
            for (const guest of there) {
              const heard = happened.news(guest.here.id, guest.role)
              send(guest, heard)
              if (heard.kind === 'anew') anew.push(guest)
            }
            // With other rules, other records that they watch are theirs to see.
            for (const guest of anew) yield* sendWatching(guest)
          }),
        )

        /** In a turn with the base, so nothing changes in it meanwhile: nothing is missed, and nothing comes twice. */
        const enter = Effect.fnUntraced(function* (
          who: Who,
          actor: Actor,
          base: string,
          after: number,
          line: Guest['line'],
        ): Effect.fn.Return<void, Fails, Scope.Scope> {
          const role = yield* orNo(bases.access(actor, base))
          if (isNo(role)) {
            Queue.offerUnsafe(line, { kind: 'closed', why: 'no_access' })
            return
          }
          const connection = newId('c_'),
            { id, name } = actor.person,
            guest: Guest = { base, who, actor, role, here: { id, name }, line }
          let isKnown = false
          yield* Effect.acquireRelease(
            Effect.sync(() => guests.set(connection, guest)),
            () =>
              Effect.sync(() => {
                if (guests.delete(connection) && isKnown) tellWho(base)
              }),
          )
          send(guest, (yield* bases.about(base))(role))
          yield* sendWatching(guest)
          for (const event of yield* bases.missed(actor, base, after)) send(guest, event)
          isKnown = true
          tellWho(base)
        })
        return Rooms.of({
          join: (who, actor, base, after) =>
            Stream.callback<LiveEvent, Fails>((line) =>
              changes.between(base, enter(who, actor, base, after, line)),
            ).pipe(Stream.takeUntil(({ kind }) => kind === 'closed')),
          signedOut: (session) =>
            Effect.sync(() => {
              for (const guest of [...guests.values()]) if (guest.who.session === session) end(guest, 'signed_out')
            }),
          tell: Effect.fnUntraced(function* (base, event) {
            for (const guest of yield* admitted(base, on(base))) send(guest, event)
          }),
        })
      }),
    )
}
