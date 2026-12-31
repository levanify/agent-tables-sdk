import { type Change, idsFrom, type RawEdit, request } from './change.ts'
import { timeNow } from './clock.ts'
import { limitedRequest } from './limited.ts'
import type { Base } from './model.ts'
import { isRefusal, type Refusal, type Role } from './refusal.ts'
import { apply } from './tree.ts'

export interface Me {
  readonly id: string
  readonly name: string
}
export interface Waiting {
  readonly changeId: string
  readonly baseRevision: number
  readonly says: string
  readonly edits: readonly RawEdit[]
  readonly at: string
}
/**
 * The copy a page works on: what the server has, and on top the edits that are still on their way.
 * When a change of somebody else comes in, the waiting edits are worked out again on top of it.
 */
export class LocalCopy {
  readonly #me: Me
  #role: Role
  #limited: boolean
  #saved: Base
  #shown: Base
  #revision: number
  #waiting: readonly Waiting[] = []
  constructor(base: Base, revision: number, me: Me, role: Role, limited = false) {
    this.#saved = base
    this.#shown = base
    this.#revision = revision
    this.#me = me
    this.#role = role
    this.#limited = limited
  }
  get role(): Role {
    return this.#role
  }
  /** Whether some of the base is not theirs to see or change. */
  get limited(): boolean {
    return this.#limited
  }
  get base(): Base {
    return this.#shown
  }
  get revision(): number {
    return this.#revision
  }
  get waiting(): readonly Waiting[] {
    return this.#waiting
  }
  #try(base: Base, { changeId, edits, at }: Waiting) {
    const context = {
      id: idsFrom(changeId),
      by: this.#me.id,
      byName: this.#me.name,
      isOwner: this.#role === 'owner',
      now: at,
    }
    if (!this.#limited) return request(base, edits, context, this.#role)
    const done = limitedRequest({ seen: base }, edits, context, this.#role)
    return isRefusal(done) ? done : done.seen
  }
  /** Goes on from another state of the base, with the edits that are still on their way on top of it. */
  anew(base: Base, revision: number, role: Role, limited: boolean): void {
    this.#saved = { ...base, ...(this.#saved.people === undefined ? {} : { people: this.#saved.people }) }
    this.#revision = revision
    this.may(role, limited)
  }
  may(role: Role, limited: boolean): void {
    this.#role = role
    this.#limited = limited
    this.#settle(this.#waiting)
  }
  /** Tells the copy who has this base. */
  know(people: NonNullable<Base['people']>): void {
    this.#saved = { ...this.#saved, people }
    this.#settle(this.#waiting)
  }
  edit(changeId: string, says: string, edits: readonly RawEdit[]): Waiting | Refusal {
    const next = { changeId, says, edits, baseRevision: this.#revision, at: new Date(timeNow()).toISOString() },
      done = this.#try(this.#shown, next)
    if (isRefusal(done)) return done
    this.#shown = done.base
    this.#waiting = [...this.#waiting, next]
    return next
  }
  /** Takes a change from the server. Changes come in order, and one that is known already is left out. */
  take(change: Change): void {
    if (change.revision <= this.#revision) return
    if (change.revision !== this.#revision + 1) throw new Error('A change is missing')
    const next = apply(this.#saved, change.puts)
    if (isRefusal(next)) throw new Error('The copy is not the same as the one on the server')
    this.#saved = next
    this.#revision = change.revision
    this.#settle(this.#waiting.filter(({ changeId }) => changeId !== change.changeId))
  }
  /** Takes back an edit that the server refused. */
  drop(changeId: string): void {
    this.#settle(this.#waiting.filter((one) => one.changeId !== changeId))
  }
  #settle(waiting: readonly Waiting[]): void {
    let base = this.#saved
    for (const one of waiting) {
      const done = this.#try(base, one)
      // It no longer fits. The server will refuse it too, and say why.
      if (!isRefusal(done)) base = done.base
    }
    this.#waiting = waiting
    this.#shown = base
  }
}
