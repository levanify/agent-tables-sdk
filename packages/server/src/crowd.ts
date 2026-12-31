import { AccessError, type Identity, type People, type Principal, roleFrom, type Share } from '@agent-access/client'
import type { Sql } from '@agent-kit/database'
import { atLeast, type KnownPerson, type Role, roles } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import type { Database } from './store.ts'

const role = Schema.Literals(roles),
  share = Schema.Struct({ principal: Schema.String, role }),
  known = Schema.Struct({ person: Schema.String, name: Schema.String, role: Schema.NullOr(role) })
type Known = typeof known.Type
const roleIn = stored(role),
  knownRows = stored(Schema.Array(known)),
  shareRows = stored(Schema.Array(share))
/** What is kept about who can open a base. */
interface About {
  readonly organization: string | null
  readonly shares: readonly Share[]
  readonly there: readonly Known[]
}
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
  readonly #db: Database
  readonly #people: People
  /** Shared by all bases: many are open to the same organization. */
  readonly #behind = new Map<Principal, Behind>()
  /** Who was at a base just now. That is newer than what was heard about everybody. */
  readonly #met = new Map<string, { readonly identity: Identity; readonly at: number }>()
  readonly #ruled = new Map<string, number>()
  constructor(db: Database, people: People) {
    this.#db = db
    this.#people = people
  }
  async shares(base: string, sql: Sql = this.#db): Promise<Share[]> {
    return sharesIn(await sql.all('SELECT principal, role FROM shares WHERE base = $1', [base]))
  }
  /**
   * What lets somebody in now, or nothing if the base is not there. A base is never open to everybody. What is open
   * are its forms and links.
   */
  async enter(base: string, identity: Identity, sql: Sql = this.#db): Promise<Role | undefined> {
    const { id, name } = identity.person
    const rows = await sql.all(
      `SELECT s.principal, s.role, c.name, c.role AS known FROM bases b JOIN shares s ON s.base = b.id
       LEFT JOIN crowd c ON c.base = b.id AND c.person = $2 WHERE b.id = $1 AND b.deleted IS NULL`,
      [base, id],
    )
    const has = roleFrom(sharesIn(rows), identity, { sharePublicly: false }) ?? undefined
    // An agent has less than its person, so it says nothing about them.
    if (has === undefined || 'agent' in identity) return has
    this.#meet(base, identity)
    if (rows[0]?.name !== name || rows[0].known !== has) await this.#note(sql, base, id, name, has)
    return has
  }
  /** What lets each of them in now, for many at once. */
  async enterAll(base: string, identities: readonly Identity[]): Promise<readonly (Role | undefined)[]> {
    const isThere = await this.#db.one('SELECT 1 FROM bases WHERE id = $1 AND deleted IS NULL', [base]),
      shares = isThere === undefined ? [] : await this.shares(base)
    return identities.map((identity) => {
      const has = roleFrom(shares, identity, { sharePublicly: false }) ?? undefined
      if (has !== undefined && !('agent' in identity)) this.#meet(base, identity)
      return has
    })
  }
  #meet(base: string, identity: Identity): void {
    const key = `${base} ${identity.person.id}`
    this.#met.delete(key)
    this.#met.set(key, { identity, at: Date.now() })
    for (const [oldest, { at }] of this.#met) {
      if (Date.now() - at < fresh) break
      this.#met.delete(oldest)
    }
  }
  /** What was last heard of the roles of these people in a base that is there. */
  async rolesOf(base: string, people: readonly string[], sql: Sql = this.#db): Promise<ReadonlyMap<string, Role>> {
    const rows = await sql.all(
      `SELECT c.person, c.role FROM crowd c JOIN bases b ON b.id = c.base
       WHERE c.base = $1 AND c.person = ANY($2) AND c.role IS NOT NULL AND b.deleted IS NULL`,
      [base, [...people]],
    )
    return new Map(rows.map((row) => [String(row.person), roleIn(row.role)]))
  }
  /** Everybody this base can name: who has it, and who had it once. By name. */
  async people(base: string, sql: Sql = this.#db): Promise<readonly KnownPerson[]> {
    return knownIn(await sql.all('SELECT person, name, role FROM crowd WHERE base = $1 ORDER BY name, person', [base]))
  }
  /** Whether the organization of the base lets its people open things to everybody. */
  async mayBePublic(base: string, sql: Sql = this.#db): Promise<boolean> {
    return (await sql.one('SELECT publicly FROM bases WHERE id = $1', [base]))?.publicly === true
  }
  async isFresh(base: string): Promise<boolean> {
    return this.#isHeard(base, await this.#about(base, this.#db))
  }
  #isHeard(base: string, { organization, shares }: About): boolean {
    return (
      shares.every(({ principal }) => isNew(this.#behind.get(principal)?.at)) &&
      (organization === null || isNew(this.#ruled.get(base)))
    )
  }
  /** Asks for what we do not know, or not any more. Goes on with what it has if there is no answer. */
  async load(base: string): Promise<void> {
    const about = await this.#about(base, this.#db),
      { organization, shares } = about
    if (this.#isHeard(base, about)) return this.#sort(base, about)
    const now = Date.now(),
      old = shares.map(({ principal }) => principal).filter((one) => !isNew(this.#behind.get(one)?.at))
    try {
      for (let at = 0; at < old.length; at += 200)
        for (const { principal, people, more } of await this.#people.call('members', {
          principals: old.slice(at, at + 200),
        }))
          this.#behind.set(principal, { at: now, more, people: people.map(({ id, name }) => ({ id, name })) })
      if (organization !== null) {
        const { sharePublicly } = await this.#people.rules(organization)
        await this.#db.run('UPDATE bases SET publicly = $1 WHERE id = $2 AND publicly <> $1', [sharePublicly, base])
        this.#ruled.set(base, now)
      }
      await this.#sort(base, await this.#about(base, this.#db))
      await this.#askForTheRest(base)
    } catch (error) {
      if (!(error instanceof AccessError) || error.code !== 'upstream') throw error
    }
  }
  /** What is known about a base in one look. A base that is not there has nobody. */
  async #about(base: string, sql: Sql): Promise<About> {
    const row = await sql.one(
      `SELECT organization, (SELECT json_agg(json_build_object('principal', principal, 'role', role)) FROM shares
       WHERE base = b.id) AS shares, (SELECT json_agg(json_build_object('person', person, 'name', name, 'role', role))
       FROM crowd WHERE base = b.id) AS there FROM bases b WHERE id = $1`,
      [base],
    )
    return {
      organization: typeof row?.organization === 'string' ? row.organization : null,
      shares: sharesIn((row?.shares ?? []) as readonly object[]),
      there: knownRows(row?.there ?? []),
    }
  }
  /** Works out everybody's role from what was heard. Most often nothing is different, and nothing is written. */
  async #sort(base: string, about: About): Promise<void> {
    if (this.#different(base, about).length === 0) return
    await this.#db.transaction(
      async (sql) => {
        for (const { person, name, role } of this.#different(base, await this.#about(base, sql)))
          await (role === null ? this.#leave(sql, base, person) : this.#note(sql, base, person, name, role))
      },
      { lock: `crowd:${base}` },
    )
  }
  /** Those about whom something else is noted than what was heard. */
  #different(base: string, { shares, there }: About): readonly Known[] {
    const now = new Map<string, { readonly name: string; readonly role: Role }>()
    for (const { principal, role } of shares)
      for (const { id, name } of this.#behind.get(principal)?.people ?? []) {
        const before = now.get(id)
        if (before === undefined || !atLeast(before.role, role)) now.set(id, { name, role })
      }
    const isAll = shares.every(({ principal }) => this.#behind.get(principal)?.more === false),
      left: Known[] = []
    for (const { person, name, role } of there) {
      const met = this.#met.get(`${base} ${person}`)
      if (met !== undefined && isNew(met.at)) {
        const has = roleFrom(shares, met.identity, { sharePublicly: false })
        if (has === null) now.delete(person)
        else now.set(person, { name: met.identity.person.name, role: has })
      }
      if (isAll && role !== null && !now.has(person)) left.push({ person, name, role: null })
    }
    const before = new Map(there.map((one) => [one.person, one]))
    const noted = [...now].flatMap(([person, { name, role }]) => {
      const was = before.get(person)
      return was?.name === name && was.role === role ? [] : [{ person, name, role }]
    })
    return [...left, ...noted]
  }
  /** In an organization of thousands not everybody is listed, so those whom the base knows are asked for alone. */
  async #askForTheRest(base: string): Promise<void> {
    const { shares, there } = await this.#about(base, this.#db),
      large = shares.filter(({ principal }) => this.#behind.get(principal)?.more === true)
    if (large.length === 0) return
    const listed = new Set(
      shares.flatMap(({ principal }) => this.#behind.get(principal)?.people.map(({ id }) => id) ?? []),
    )
    for (const { person, role } of there) {
      if (role === null || listed.has(person)) continue
      const identity = await this.#people.identity(person),
        has = identity === null ? null : roleFrom(await this.shares(base), identity, { sharePublicly: false })
      if (identity === null || has === null) await this.#leave(this.#db, base, person)
      else await this.#note(this.#db, base, person, identity.person.name, has)
    }
  }
  async #note(sql: Sql, base: string, person: string, name: string, role: Role): Promise<void> {
    await sql.run(
      `INSERT INTO crowd VALUES ($1, $2, $3, $4) ON CONFLICT (base, person) DO UPDATE
       SET name = excluded.name, role = excluded.role
       WHERE crowd.name <> excluded.name OR crowd.role IS DISTINCT FROM excluded.role`,
      [base, person, name, role],
    )
  }
  /** Records can still name them. */
  async #leave(sql: Sql, base: string, person: string): Promise<void> {
    await sql.run('UPDATE crowd SET role = NULL WHERE base = $1 AND person = $2', [base, person])
  }
}
const sharesIn = (rows: readonly object[]): Share[] => shareRows(rows) as Share[]
const isNew = (at: number | undefined): boolean => at !== undefined && Date.now() - at < fresh
/** People as records name them, from rows of the crowd. */
export const knownIn = (rows: unknown): readonly KnownPerson[] =>
  knownRows(rows ?? []).map(({ person, name, role }) => ({
    id: person,
    name,
    ...(role === null ? { gone: true } : {}),
  }))
