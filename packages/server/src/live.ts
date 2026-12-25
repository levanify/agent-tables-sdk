import { isRefusal, type LiveEvent, type PersonHere, type Role } from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Crowd } from './crowd.ts'
import type { Inbox } from './inbox.ts'
import type { Actor } from './people.ts'
import { newId } from './tokens.ts'

/** Asks who sent the request that opened a line. Nobody, once they have signed out or their account has ended. */
interface Who {
  /** The same for all windows of one browser. */
  readonly session: string
  readonly now: () => Promise<Actor | undefined>
}
interface Guest {
  readonly base: string
  readonly who: Who
  /** Who this is, as we last heard. */
  actor: Actor
  /** What their window was told that they may do. */
  role: Role
  readonly here: PersonHere
  readonly send: (event: LiveEvent) => void
}
type Why = Extract<LiveEvent, { kind: 'closed' }>['why']

/** How often everybody on a line is asked for again. Who left an organization is out within this and a minute. */
export const usualCheck = 10_000

/** Who has which base open, and what each of them is told. */
export class Rooms {
  readonly #bases: Bases
  readonly #inbox: Inbox
  readonly #crowd: Crowd
  readonly #checking: ReturnType<typeof setInterval>
  readonly #guests = new Map<string, Guest>()
  constructor(bases: Bases, inbox: Inbox, crowd: Crowd, checkEvery = usualCheck) {
    this.#bases = bases
    this.#inbox = inbox
    this.#crowd = crowd
    this.#checking = setInterval(() => void this.check(), checkEvery)
    this.#checking.unref()
    inbox.listen((person, event, base) => {
      for (const guest of [...this.#guests.values()])
        if (guest.here.id === person && (base === undefined || guest.base === base)) this.#deliver(guest, event)
    })
    bases.listen((base, happened) => {
      for (const guest of this.#on(base))
        switch (happened.kind) {
          case 'deleted':
            this.#end(guest, 'deleted')
            break
          case 'renamed':
            if (this.#may(guest)) this.#sendBase(guest)
            break
          case 'shared':
            this.#may(guest)
            break
          case 'changed': {
            if (!this.#may(guest)) break
            const heard = happened.news(guest.here.id, guest.role)
            guest.send(heard)
            // With other rules, other records that they watch are theirs to see.
            if (heard.kind === 'anew') guest.send(this.#watching(guest))
          }
        }
    })
  }
  readonly close = (): void => {
    clearInterval(this.#checking)
    this.#guests.clear()
  }
  /** Sends what was missed since that revision, then everything that follows. */
  join(who: Who, actor: Actor, base: string, after: number, send: Guest['send']): () => void {
    const role = this.#bases.access(actor, base)
    if (isRefusal(role)) {
      send({ kind: 'closed', why: 'no_access' })
      return () => undefined
    }
    const connection = newId('c_'),
      { id, name } = actor.person,
      guest: Guest = { base, who, actor, role, here: { id, name }, send }
    this.#guests.set(connection, guest)
    this.#sendBase(guest)
    send(this.#watching(guest))
    for (const event of this.#bases.missed(actor, base, after)) send(event)
    this.#tellWho(base)
    return () => {
      if (this.#guests.delete(connection)) this.#tellWho(base)
    }
  }
  /** Asks again who everybody is, and ends the line of whoever has signed out or lost the base. */
  async check(): Promise<void> {
    await Promise.all(
      [...this.#guests.values()].map(async (guest) => {
        // Whoever cannot be asked for in time is treated as gone. Their page tries again by itself.
        const actor = await guest.who.now().catch(() => undefined)
        if (actor === undefined || actor.person.id !== guest.here.id) return this.#end(guest, 'signed_out')
        guest.actor = actor
        this.#may(guest)
      }),
    )
    for (const base of new Set([...this.#guests.values()].map((guest) => guest.base)))
      await this.#crowd.load(base).catch((error) => console.error('Asking who can open a base failed:', error))
  }
  /** Ends all lines of a browser that signs out. */
  signedOut(session: string): void {
    for (const guest of [...this.#guests.values()]) if (guest.who.session === session) this.#end(guest, 'signed_out')
  }
  /** Tells everybody who has this base open. */
  tell(base: string, event: LiveEvent): void {
    for (const guest of this.#on(base)) this.#deliver(guest, event)
  }

  #on(base: string): readonly Guest[] {
    return [...this.#guests.values()].filter((guest) => guest.base === base)
  }
  /** Asked before anything is sent, so a line that should have ended carries nothing more. */
  #may(guest: Guest): boolean {
    const role = this.#bases.access(guest.actor, guest.base)
    if (isRefusal(role)) {
      this.#end(guest, 'no_access')
      return false
    }
    if (role !== guest.role) {
      guest.role = role
      this.#sendBase(guest)
      guest.send(this.#watching(guest))
    }
    return true
  }
  #sendBase({ base, role, send }: Guest): void {
    send(this.#bases.about(base, role))
  }
  #deliver(guest: Guest, event: LiveEvent): void {
    if (this.#may(guest)) guest.send(event)
  }
  #end(guest: Guest, why: Why): void {
    for (const [connection, one] of this.#guests) if (one === guest) this.#guests.delete(connection)
    guest.send({ kind: 'closed', why })
    this.#tellWho(guest.base)
  }
  #watching({ actor, base }: Guest): LiveEvent {
    return { kind: 'watching', records: [...this.#inbox.watched(actor, base)] }
  }
  #tellWho(base: string): void {
    const people = [...new Map(this.#on(base).map(({ here }) => [here.id, here])).values()]
    for (const guest of this.#on(base)) guest.send({ kind: 'people', people })
  }
}
