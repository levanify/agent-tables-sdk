import { isRefusal, type LiveEvent, type PersonHere, type Role } from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Crowd } from './crowd.ts'
import type { Going } from './going.ts'
import type { Inbox } from './inbox.ts'
import type { Actor } from './people.ts'
import { newId } from './rules/tokens.ts'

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
  constructor(bases: Bases, inbox: Inbox, crowd: Crowd, going: Going, checkEvery = usualCheck) {
    this.#bases = bases
    this.#inbox = inbox
    this.#crowd = crowd
    this.#checking = setInterval(() => going.start('Asking who is still here', this.check()), checkEvery)
    this.#checking.unref()
    inbox.listen(async (person, event, base) => {
      const theirs = [...this.#guests.values()].filter(
        (guest) => guest.here.id === person && (base === undefined || guest.base === base),
      )
      for (const place of new Set(theirs.map((guest) => guest.base)))
        for (const guest of await this.#admitted(
          place,
          theirs.filter((guest) => guest.base === place),
        ))
          guest.send(event)
    })
    bases.listen(async (base, happened) => {
      if (this.#on(base).length === 0) return
      if (happened.kind === 'deleted') {
        for (const guest of this.#on(base)) this.#end(guest, 'deleted')
        return
      }
      const guests = await this.#admitted(base, this.#on(base), happened.kind === 'renamed')
      if (happened.kind !== 'changed') return
      const anew: Guest[] = []
      for (const guest of guests) {
        const heard = happened.news(guest.here.id, guest.role)
        guest.send(heard)
        if (heard.kind === 'anew') anew.push(guest)
      }
      // With other rules, other records that they watch are theirs to see.
      for (const guest of anew) await this.#sendWatching(guest)
    })
  }
  readonly close = (): void => {
    clearInterval(this.#checking)
    this.#guests.clear()
  }
  /**
   * Sends what was missed since that revision, then everything that follows. Nothing changes in the base while this
   * goes on, so nothing is missed and nothing comes twice. Gives a function that ends the line.
   */
  join(who: Who, actor: Actor, base: string, after: number, send: Guest['send']): Promise<() => void> {
    return this.#bases.between(base, async () => {
      const role = await this.#bases.access(actor, base)
      if (isRefusal(role)) {
        send({ kind: 'closed', why: 'no_access' })
        return () => undefined
      }
      const connection = newId('c_'),
        { id, name } = actor.person,
        guest: Guest = { base, who, actor, role, here: { id, name }, send }
      this.#guests.set(connection, guest)
      try {
        send((await this.#bases.about(base))(role))
        await this.#sendWatching(guest)
        for (const event of await this.#bases.missed(actor, base, after)) send(event)
      } catch (error) {
        this.#guests.delete(connection)
        throw error
      }
      this.#tellWho(base)
      return () => {
        if (this.#guests.delete(connection)) this.#tellWho(base)
      }
    })
  }
  /** Asks again who everybody is, and ends the line of whoever has signed out or lost the base. */
  async check(): Promise<void> {
    await Promise.all(
      [...this.#guests.values()].map(async (guest) => {
        // Whoever cannot be asked for in time is treated as gone. Their page tries again by itself.
        const actor = await guest.who.now().catch(() => undefined)
        if (actor === undefined || actor.person.id !== guest.here.id) this.#end(guest, 'signed_out')
        else guest.actor = actor
      }),
    )
    for (const base of new Set([...this.#guests.values()].map((guest) => guest.base)))
      try {
        await this.#bases.between(base, () => this.#admitted(base, this.#on(base)))
        await this.#crowd.load(base)
      } catch (error) {
        console.error('Asking who can open a base failed:', error)
      }
  }
  /** Ends all lines of a browser that signs out. */
  signedOut(session: string): void {
    for (const guest of [...this.#guests.values()]) if (guest.who.session === session) this.#end(guest, 'signed_out')
  }
  /** Tells everybody who has this base open. */
  async tell(base: string, event: LiveEvent): Promise<void> {
    for (const guest of await this.#admitted(base, this.#on(base))) guest.send(event)
  }

  #on(base: string): readonly Guest[] {
    return [...this.#guests.values()].filter((guest) => guest.base === base)
  }
  /**
   * Those who may still have the base. Asked before anything is sent, so a line that should have ended carries nothing
   * more. Tells whoever may do something else now, or all of them.
   */
  async #admitted(base: string, guests: readonly Guest[], all = false): Promise<readonly Guest[]> {
    if (guests.length === 0) return []
    const roles = await this.#crowd.enterAll(
      base,
      guests.map(({ actor }) => actor.identity),
    )
    const isNew = guests.filter((guest, at) => roles[at] !== undefined && roles[at] !== guest.role),
      about = all || isNew.length > 0 ? await this.#bases.about(base) : undefined,
      isHere = new Set(this.#guests.values())
    const admitted = guests.filter((guest, at) => {
      const role = roles[at]
      // Their line may have ended while we asked.
      if (!isHere.has(guest)) return false
      if (role === undefined) {
        this.#end(guest, 'no_access')
        return false
      }
      guest.role = role
      if (about !== undefined && (all || isNew.includes(guest))) guest.send(about(role))
      return true
    })
    for (const guest of admitted) if (isNew.includes(guest)) await this.#sendWatching(guest)
    return admitted
  }
  #end(guest: Guest, why: Why): void {
    for (const [connection, one] of this.#guests) if (one === guest) this.#guests.delete(connection)
    guest.send({ kind: 'closed', why })
    this.#tellWho(guest.base)
  }
  async #sendWatching({ actor, base, send }: Guest): Promise<void> {
    send({ kind: 'watching', records: [...(await this.#inbox.watched(actor, base))] })
  }
  #tellWho(base: string): void {
    const people = [...new Map(this.#on(base).map(({ here }) => [here.id, here])).values()]
    for (const guest of this.#on(base)) guest.send({ kind: 'people', people })
  }
}
