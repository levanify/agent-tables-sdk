import { isRefusal, type Refusal, type Role, refuse } from '@agent-tables/engine'
import type { Clock } from './clock.ts'
import { Limits } from './limits.ts'
import type { Store } from './store.ts'
import { hashPassword, newId, newToken, passwordMatches, printOf } from './tokens.ts'

export interface Person {
  readonly id: string
  readonly name: string
  readonly email: string
}
/** Who asks: a person in the browser, or an agent that acts for one. */
export interface Actor {
  readonly person: Person
  readonly via: 'web' | 'agent'
  /** What others see beside a change. */
  readonly shownAs: string
  readonly mayEdit: boolean
}
export interface SignUp {
  readonly name: string
  readonly email: string
  readonly password: string
  readonly invite?: string | undefined
}
/** Wrong tries within 15 minutes: of one visitor for one account, of one visitor, and for one account. */
const mostTries = { own: 10, visitor: 50, account: 500 }
const sessionLasts = 30 * 24 * 60 * 60_000
const inviteLasts = 14 * 24 * 60 * 60_000
/** Checked when nobody has the address, so that an answer takes as long as for a wrong password. */
const nobody = `${'00'.repeat(16)}:${'00'.repeat(32)}`

export class People {
  readonly #store: Store
  readonly #tries: Limits
  constructor(store: Store, clock: Clock) {
    this.#store = store
    this.#tries = new Limits(clock, 15 * 60_000)
  }
  get isEmpty(): boolean {
    return this.#store.one('SELECT 1 FROM people LIMIT 1') === undefined
  }

  /** The first person needs no invitation. Everybody else comes in through one. */
  async signUp({ name, email, password, invite }: SignUp, visitor: string): Promise<string | Refusal> {
    const address = email.trim().toLowerCase(),
      tried = this.#try([[`visitor ${visitor}`, mostTries.visitor]])
    if (isRefusal(tried)) return tried
    const hash = await hashPassword(password)
    return this.#store.together(() => {
      const invitation = invite === undefined ? undefined : this.#invitation(invite)
      if (!this.isEmpty) {
        if (invitation === undefined)
          return refuse('not_allowed', 'Ask somebody who uses this server for an invitation')
        if (invitation['email'] !== address)
          return refuse('not_allowed', 'This invitation is for another email address')
      }
      if (this.#store.one('SELECT 1 FROM people WHERE email = ?', address) !== undefined)
        return refuse('invalid', 'There is an account with this address. Sign in instead')
      const id = newId('u_')
      this.#store.run(
        'INSERT INTO people VALUES (?, ?, ?, ?, ?)',
        id,
        address,
        name.trim(),
        hash,
        new Date().toISOString(),
      )
      if (invite !== undefined && invitation !== undefined) this.#join(id, invite)
      tried()
      return this.#startSession(id)
    })
  }

  #invitation(token: string) {
    return this.#store.one(
      'SELECT email, base FROM invites WHERE token = ? AND expires > ?',
      printOf(token),
      Date.now(),
    )
  }
  /** Only the base of this link: nobody has checked that the address is really theirs. */
  #join(person: string, token: string): void {
    this.#store.run(
      'INSERT OR IGNORE INTO members SELECT base, ?, role FROM invites WHERE token = ?',
      person,
      printOf(token),
    )
    this.#store.run('DELETE FROM invites WHERE token = ?', printOf(token))
  }
  accept(person: Person, token: string): string | Refusal {
    return this.#store.together(() => {
      const invitation = this.#invitation(token)
      if (invitation === undefined)
        return refuse('not_there', 'This invitation is used or has ended. Ask for a new one')
      if (invitation['email'] !== person.email)
        return refuse('not_allowed', 'This invitation is for another email address')
      this.#join(person.id, token)
      return String(invitation['base'])
    })
  }

  async signIn(email: string, password: string, visitor: string): Promise<string | Refusal> {
    const address = email.trim().toLowerCase(),
      // Nobody can lock somebody else out with a few wrong tries of their own.
      tried = this.#try([
        [`${address} from ${visitor}`, mostTries.own],
        [`visitor ${visitor}`, mostTries.visitor],
        [`account ${address}`, mostTries.account],
      ])
    if (isRefusal(tried)) return tried
    const row = this.#store.one('SELECT id, password FROM people WHERE email = ?', address)
    const matches = await passwordMatches(password, row === undefined ? nobody : String(row['password']))
    if (row === undefined || !matches) return refuse('not_allowed', 'The email address or password is wrong')
    tried()
    return this.#startSession(String(row['id']))
  }
  /** Counts before anything is checked, so that tries sent at the same time all count. Gives back what went well. */
  #try(limits: readonly (readonly [what: string, most: number])[]): (() => void) | Refusal {
    // One that is stopped by its own limit does not use up the others.
    for (const [what, most] of limits)
      if (!this.#tries.take(what, most)) return refuse('too_many', 'Too many tries. Wait 15 minutes and try again')
    return () => {
      for (const [what] of limits) this.#tries.giveBack(what)
    }
  }
  #startSession(person: string): string {
    const token = newToken()
    this.#store.run('DELETE FROM sessions WHERE expires < ?', Date.now())
    this.#store.run('INSERT INTO sessions VALUES (?, ?, ?)', printOf(token), person, Date.now() + sessionLasts)
    return token
  }
  signOut(token: string): void {
    this.#store.run('DELETE FROM sessions WHERE token = ?', printOf(token))
  }

  bySession(token: string): Actor | undefined {
    const row = this.#store.one(
      'SELECT p.id, p.name, p.email FROM sessions s JOIN people p ON p.id = s.person WHERE s.token = ? AND s.expires > ?',
      printOf(token),
      Date.now(),
    )
    if (row === undefined) return undefined
    const person = personOf(row)
    return { person, via: 'web', shownAs: person.name, mayEdit: true }
  }
  /** For what goes on in somebody's name while they are away. */
  byId(id: string): Actor | undefined {
    const row = this.#store.one('SELECT id, name, email FROM people WHERE id = ?', id)
    if (row === undefined) return undefined
    const person = personOf(row)
    return { person, via: 'web', shownAs: person.name, mayEdit: true }
  }
  byKey(token: string): Actor | undefined {
    const row = this.#store.one(
      'SELECT p.id, p.name, p.email, k.id AS key, k.name AS agent, k.edits FROM keys k JOIN people p ON p.id = k.person WHERE k.token = ?',
      printOf(token),
    )
    if (row === undefined) return undefined
    this.#store.run('UPDATE keys SET used = ? WHERE id = ?', new Date().toISOString(), String(row['key']))
    const person = personOf(row)
    return { person, via: 'agent', shownAs: `${String(row['agent'])} for ${person.name}`, mayEdit: row['edits'] === 1 }
  }

  keys(person: string) {
    return this.#store
      .all('SELECT id, name, edits, created, used FROM keys WHERE person = ? ORDER BY created', person)
      .map((row) => ({
        id: row['id'],
        name: row['name'],
        edits: row['edits'] === 1,
        created: row['created'],
        used: row['used'],
      }))
  }
  /** The key itself is shown this once. */
  addKey(person: string, name: string, edits: boolean): string {
    const token = `atb_${newToken()}`
    this.#store.run(
      'INSERT INTO keys VALUES (?, ?, ?, ?, ?, ?, NULL)',
      newId('k_'),
      printOf(token),
      person,
      name,
      edits ? 1 : 0,
      new Date().toISOString(),
    )
    return token
  }
  removeKey(person: string, id: string): void {
    this.#store.run('DELETE FROM keys WHERE id = ? AND person = ?', id, person)
  }

  byEmail(email: string): Person | undefined {
    const row = this.#store.one('SELECT id, name, email FROM people WHERE email = ?', email.trim().toLowerCase())
    return row === undefined ? undefined : personOf(row)
  }
  /** A new link for the same address and base replaces the one before. */
  invite(email: string, base: string, role: Role): string {
    const token = newToken()
    this.#store.run(
      'INSERT OR REPLACE INTO invites VALUES (?, ?, ?, ?, ?)',
      printOf(token),
      email.trim().toLowerCase(),
      base,
      role,
      Date.now() + inviteLasts,
    )
    return token
  }
}
const personOf = (row: Readonly<Record<string, unknown>>): Person => ({
  id: String(row['id']),
  name: String(row['name']),
  email: String(row['email']),
})
