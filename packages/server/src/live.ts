import { isRefusal, type LiveEvent, type PersonHere } from '@agent-tables/engine'
import type { Bases } from './bases.ts'
import type { Inbox } from './inbox.ts'
import type { Actor } from './people.ts'
import { newId } from './tokens.ts'

interface Guest {
  readonly base: string
  readonly person: string
  readonly here: PersonHere
  readonly send: (event: LiveEvent) => void
}

/** Who has which base open, and what each of them is told. */
export class Rooms {
  readonly #bases: Bases
  readonly #inbox: Inbox
  readonly #guests = new Map<string, Guest>()
  constructor(bases: Bases, inbox: Inbox) {
    this.#bases = bases
    this.#inbox = inbox
    inbox.listen((person, event, base) => {
      for (const guest of this.#guests.values())
        if (guest.person === person && (base === undefined || guest.base === base)) guest.send(event)
    })
    bases.listen((base, event, only) => {
      for (const [connection, guest] of this.#guests) {
        if (guest.base !== base || (only !== undefined && guest.person !== only)) continue
        const heard = typeof event === 'function' ? event(guest.person) : event
        guest.send(heard)
        // With other rules, other records that they watch are theirs to see.
        if (heard.kind === 'anew') guest.send(this.#watching(guest.person, base))
        if (heard.kind === 'closed') this.#guests.delete(connection)
      }
      if (typeof event !== 'function' && event.kind === 'closed') this.#tellWho(base)
    })
  }
  /** Sends what was missed since that revision, then everything that follows. */
  join(actor: Actor, base: string, after: number, send: (event: LiveEvent) => void): () => void {
    const role = this.#bases.access(actor, base)
    if (isRefusal(role)) {
      send({ kind: 'closed', why: 'no_access' })
      return () => undefined
    }
    const connection = newId('c_'),
      { id, name } = actor.person
    this.#guests.set(connection, { base, person: id, here: { id, name }, send })
    send(this.#bases.about(base, role))
    send(this.#watching(id, base))
    for (const event of this.#bases.missed(actor, base, after)) send(event)
    this.#tellWho(base)
    return () => {
      if (this.#guests.delete(connection)) this.#tellWho(base)
    }
  }
  #watching(person: string, base: string): LiveEvent {
    return { kind: 'watching', records: [...this.#inbox.watched(person, base)] }
  }
  /** Tells everybody who has this base open. */
  tell(base: string, event: LiveEvent): void {
    for (const guest of this.#guests.values()) if (guest.base === base) guest.send(event)
  }
  #tellWho(base: string): void {
    const guests = [...this.#guests.values()].filter((guest) => guest.base === base),
      people = [...new Map(guests.map((guest) => [guest.person, guest.here])).values()]
    for (const guest of guests) guest.send({ kind: 'people', people })
  }
}
