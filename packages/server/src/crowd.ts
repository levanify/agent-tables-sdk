import { AccessError, type Identity, type People, type Principal, roleFrom, type Share } from '@agent-access/client'
import { atLeast, type KnownPerson, type Role, roles } from '@agent-tables/engine'
import { z } from 'zod'
import type { Store } from './store.ts'

const role = z.enum(roles)
/** As long as an identity is remembered, so that everything about one person changes within a minute. */
const fresh = 60_000

interface Behind {
  readonly people: readonly { readonly id: string; readonly name: string }[]
  /** There are more than these. */
  readonly more: boolean
  readonly at: number
}

/**
 * The people behind the shares of a base: whom a record can name, who is told of a comment, who still answers for a
 * link. It is what was last heard, kept with the base, because a change cannot wait for an answer from elsewhere and
 * workflows run when nobody is there. Whoever asks for something themselves is never decided about here, but in
 * `bases.ts`, with what lets them in.
 */
export class Crowd {
  readonly #store: Store
  readonly #people: People
  /** Shared by all bases: many are open to the same organization. */
  readonly #behind = new Map<Principal, Behind>()
  /** Who was at a base just now. That is newer than what was heard about everybody. */
  readonly #met = new Map<string, { readonly identity: Identity; readonly at: number }>()
  readonly #ruled = new Map<string, number>()
  constructor(store: Store, people: People) {
    this.#store = store
    this.#people = people
  }
  shares(base: string): Share[] {
    return this.#store
      .all('SELECT principal, role FROM shares WHERE base = ?', base)
      .map((row) => ({ principal: String(row['principal']) as Principal, role: role.parse(row['role']) }))
  }
  /** What lets somebody in now. A base is never open to everybody. What is open are its forms and links. */
  roleFrom(base: string, identity: Identity): Role | undefined {
    return roleFrom(this.shares(base), identity, { sharePublicly: false }) ?? undefined
  }
  /** An agent has less than its person, so it says nothing about them. */
  meet(base: string, identity: Identity, has: Role): void {
    if ('agent' in identity) return
    const { id, name } = identity.person
    this.#met.delete(`${base} ${id}`)
    this.#met.set(`${base} ${id}`, { identity, at: Date.now() })
    for (const [oldest, { at }] of this.#met) {
      if (Date.now() - at < fresh) break
      this.#met.delete(oldest)
    }
    this.#note(base, id, name, has)
  }
  /** What was last heard of somebody's role. */
  roleOf(base: string, person: string): Role | undefined {
    const row = this.#store.one('SELECT role FROM crowd WHERE base = ? AND person = ?', base, person)
    return role.optional().parse(row?.['role'] ?? undefined)
  }
  /** Everybody this base can name: who has it, and who had it once. By name. */
  people(base: string): readonly KnownPerson[] {
    return this.#store
      .all('SELECT person, name, role FROM crowd WHERE base = ? ORDER BY name, person', base)
      .map((row) => ({
        id: String(row['person']),
        name: String(row['name']),
        ...(row['role'] === null ? { gone: true } : {}),
      }))
  }
  /** Whether the organization of the base lets its people open things to everybody. */
  mayBePublic(base: string): boolean {
    return this.#store.one('SELECT publicly FROM bases WHERE id = ?', base)?.['publicly'] === 1
  }
  isFresh(base: string): boolean {
    const { organization, shares } = this.#about(base)
    return (
      shares.every(({ principal }) => isNew(this.#behind.get(principal)?.at)) &&
      (organization === null || isNew(this.#ruled.get(base)))
    )
  }
  /** Asks for what we do not know, or not any more. Goes on with what it has if there is no answer. */
  async load(base: string): Promise<void> {
    if (this.isFresh(base)) return this.#sort(base)
    const now = Date.now(),
      { organization, shares } = this.#about(base),
      old = shares.map(({ principal }) => principal).filter((one) => !isNew(this.#behind.get(one)?.at))
    try {
      for (let at = 0; at < old.length; at += 200)
        for (const { principal, people, more } of await this.#people.call('members', {
          principals: old.slice(at, at + 200),
        }))
          this.#behind.set(principal, { at: now, more, people: people.map(({ id, name }) => ({ id, name })) })
      if (organization !== null) {
        const { sharePublicly } = await this.#people.rules(organization)
        this.#store.run('UPDATE bases SET publicly = ? WHERE id = ?', sharePublicly ? 1 : 0, base)
        this.#ruled.set(base, now)
      }
      this.#sort(base)
      await this.#askForTheRest(base)
    } catch (error) {
      if (!(error instanceof AccessError) || error.code !== 'upstream') throw error
    }
  }
  #about(base: string) {
    const row = this.#store.one('SELECT organization FROM bases WHERE id = ?', base)
    return {
      organization: typeof row?.['organization'] === 'string' ? row['organization'] : null,
      shares: this.shares(base),
    }
  }
  /** Works out everybody's role from what was heard. */
  #sort(base: string): void {
    const shares = this.shares(base),
      now = new Map<string, { readonly name: string; readonly role: Role }>()
    for (const { principal, role } of shares)
      for (const { id, name } of this.#behind.get(principal)?.people ?? []) {
        const before = now.get(id)
        if (before === undefined || !atLeast(before.role, role)) now.set(id, { name, role })
      }
    const isAll = shares.every(({ principal }) => this.#behind.get(principal)?.more === false)
    for (const { person, role } of this.#there(base)) {
      const met = this.#met.get(`${base} ${person}`)
      if (met !== undefined && isNew(met.at)) {
        const has = roleFrom(shares, met.identity, { sharePublicly: false })
        if (has === null) now.delete(person)
        else now.set(person, { name: met.identity.person.name, role: has })
      }
      if (isAll && role !== null && !now.has(person)) this.#leave(base, person)
    }
    for (const [person, { name, role }] of now) this.#note(base, person, name, role)
  }
  /** In an organization of thousands not everybody is listed, so those whom the base knows are asked for alone. */
  async #askForTheRest(base: string): Promise<void> {
    const shares = this.shares(base),
      large = shares.filter(({ principal }) => this.#behind.get(principal)?.more === true)
    if (large.length === 0) return
    const listed = new Set(
      shares.flatMap(({ principal }) => this.#behind.get(principal)?.people.map(({ id }) => id) ?? []),
    )
    for (const { person, role } of this.#there(base)) {
      if (role === null || listed.has(person)) continue
      const identity = await this.#people.identity(person),
        has = identity === null ? null : roleFrom(this.shares(base), identity, { sharePublicly: false })
      if (identity === null || has === null) this.#leave(base, person)
      else this.#note(base, person, identity.person.name, has)
    }
  }
  #there(base: string) {
    return this.#store
      .all('SELECT person, role FROM crowd WHERE base = ?', base)
      .map((row) => ({ person: String(row['person']), role: row['role'] }))
  }
  #note(base: string, person: string, name: string, role: Role): void {
    this.#store.run(
      `INSERT INTO crowd VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, role = excluded.role
       WHERE name <> excluded.name OR role IS NOT excluded.role`,
      base,
      person,
      name,
      role,
    )
  }
  /** Records can still name them. */
  #leave(base: string, person: string): void {
    this.#store.run('UPDATE crowd SET role = NULL WHERE base = ? AND person = ?', base, person)
  }
}
const isNew = (at: number | undefined): boolean => at !== undefined && Date.now() - at < fresh
