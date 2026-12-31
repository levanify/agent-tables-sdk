import { AccessError, type Principal, type Share } from '@agent-access/client'
import type { Sql, Transaction } from '@agent-kit/database'
import {
  apply,
  atLeast,
  type Base,
  type Both,
  baseFromFile,
  broughtBack,
  type Change,
  type Done,
  emptyBase,
  filesNamed,
  find,
  type HeldFile,
  idsFrom,
  inverse,
  isAboutOthersViews,
  isLimited,
  isRefusal,
  type Json,
  type KnownPerson,
  type LiveEvent,
  limitedRequest,
  limitedUndo,
  meet,
  mentionsIn,
  type Put,
  type RawEdit,
  type RecordChange,
  type Refusal,
  type Role,
  recordChange,
  refuse,
  request,
  roles,
  Sight,
  sameRules,
  seenChange,
  seenInHistory,
  type Table,
  takenBack,
  trashName,
  undoOf,
  wasAt,
  withoutSources,
} from '@agent-tables/engine'
import { list, stored, text } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import type { Crowd } from './crowd.ts'
import { type Files, hasFile, notAdded } from './files.ts'
import { changeIn, type Held, OpenBases } from './open-bases.ts'
import { type Actor, connectionOf, mayOnlyRead } from './people.ts'
import { newId } from './rules/tokens.ts'
import type { Database } from './store.ts'
import { mayNotPublish, mayShow } from './strangers.ts'
import { type Gone, type Reader, Trail } from './trail.ts'
import type { Turns } from './turns.ts'

/** A base as one person gets it, with only what they may see. */
export interface OpenBase extends Held {
  readonly role: Role
  /** Whether some of it is not theirs to see or change. */
  readonly limited: boolean
}
/** Who a change is by. Forms and workflows have no account. */
export interface Author {
  readonly by: string
  readonly byName: string
  readonly via: Change['via']
  readonly session: string
}
interface Operation {
  readonly intent: string
  readonly fingerprint: string
}
interface Said {
  readonly operation?: Operation
  readonly connection?: string
  readonly changeId: string
  readonly says: string
  readonly undoes?: string
}
/** The places in the trash that somebody wants back. */
export const trashItems = list(text(200), 1_000, 1)
export interface RecordAsked {
  readonly table: string
  readonly record: string
  /** Only changes before this revision. */
  readonly before?: number | undefined
  readonly limit?: number | undefined
}
/** Throws if whoever asks may not share, going by the shares as they are at that moment. */
type Check = (shares: readonly Share[]) => void
/** What a change looks like depends on who looks. */
type News = (person: string, role: Role) => LiveEvent
/** What happened to a base. Who has it open is told what that means for them. */
export type Happened =
  { readonly kind: 'changed'; readonly news: News } | { readonly kind: 'renamed' | 'shared' | 'deleted' }
/** Hears of everything in the order in which it happened, so what comes next in this base waits for it. */
type Listener = (base: string, happened: Happened) => Promise<void>
/** Where a new base belongs: in an organization, or where another base of this person is. */
export interface Place {
  readonly organization?: string | undefined
  readonly beside?: string | undefined
}
/** What is left to do once a change is saved. Whoever made the change waits for it. */
type Then = () => Promise<unknown>
/**
 * Notes what follows from a change, in the same transaction, so that neither is ever there without the other. Gets the
 * base before and after it.
 */
type Watcher = (sql: Sql, base: string, change: Change, before: Base, after: Base) => Promise<Then | undefined>
/** Why there is no change, or the steps of one. */
type Made = Done | Refusal
/** Works out a change of the base as it is now. */
type Make = (held: Held, sql: Transaction) => Made | Promise<Made>
/** One turn with a base, in which nobody else changes it. All of it happens or nothing. */
export interface Turn {
  readonly sql: Transaction
  /** Saves one change. The same changeId from the same author happens once. */
  readonly write: (author: Author, said: Said, make: Make) => Promise<Change | Refusal>
}

const sightsAtOnce = 1_000
const mostRecords = 100_000
const roleIn = stored(Schema.Literals(roles))
const notThere = () => refuse('not_there', 'There is no such base, or you have no access to it')
const notAll = (what: string) => refuse('not_allowed', `Not all of this base is open to you, so ${what}`)
export class Bases {
  readonly #db: Database
  readonly #turns: Turns
  readonly #files: Files
  readonly #crowd: Crowd
  readonly #trail: Trail
  readonly #open: OpenBases
  readonly #sights = new Map<string, Sight>()
  readonly #hidden = new Map<string, { readonly upTo: number; readonly until: number }>()
  readonly #listeners = new Set<Listener>()
  readonly #watchers = new Set<Watcher>()
  constructor(db: Database, turns: Turns, files: Files, crowd: Crowd) {
    this.#db = db
    this.#turns = turns
    this.#crowd = crowd
    this.#files = files
    this.#trail = new Trail(db)
    this.#open = new OpenBases(db, (base) => {
      for (const key of this.#sights.keys()) if (key.startsWith(`${base} `)) this.#sights.delete(key)
    })
  }
  readonly listen = (listener: Listener): void => {
    this.#listeners.add(listener)
  }
  readonly watch = (watcher: Watcher): void => {
    this.#watchers.add(watcher)
  }
  async #tell(base: string, happened: Happened): Promise<void> {
    for (const listener of this.#listeners)
      await listener(base, happened).catch((error: unknown) =>
        console.error(`Not everybody heard what happened to base ${base}:`, error),
      )
  }
  /** Something else that has to happen between two changes. */
  between<T>(base: string, work: () => Promise<T>): Promise<T> {
    return this.#turns.take(base, work)
  }

  /**
   * What was last heard of the roles of these people, for work that nobody asks for at the moment. What somebody asks
   * for themselves goes through `access`.
   */
  rolesOf(base: string, people: readonly string[], sql: Sql = this.#db): Promise<ReadonlyMap<string, Role>> {
    return this.#crowd.rolesOf(base, people, sql)
  }
  /** The base as each of these people sees it now, without them asking: for what they are told. */
  async seen(base: string, people: readonly string[], sql: Sql = this.#db): Promise<ReadonlyMap<string, OpenBase>> {
    const roles = await this.#crowd.rolesOf(base, people, sql)
    if (roles.size === 0) return new Map()
    const whole = await this.whole(base, sql)
    return new Map([...roles].map(([person, role]) => [person, this.#seenAs(base, whole, person, role)]))
  }
  #seenAs(base: string, { base: whole, revision }: Held, person: string, role: Role): OpenBase {
    return { base: this.#sight(base, person, role).of(whole), revision, role, limited: isLimited(whole, role) }
  }
  /** What the actor may do here, or why they may not. */
  async access(actor: Actor, base: string, needs: Role = 'viewer', sql: Sql = this.#db): Promise<Role | Refusal> {
    const has = await this.#crowd.enter(base, actor.identity, sql)
    if (has === undefined) return notThere()
    if (!atLeast(has, needs)) return refuse('not_allowed', `You are ${has} of this base, and this needs ${needs}`)
    if (needs !== 'viewer' && !actor.mayEdit) return refuse('not_allowed', mayOnlyRead)
    return has
  }
  /** Whether the actor may open something of this base to people without an account. */
  async mayPublish(actor: Actor, base: string, sql: Sql = this.#db): Promise<Refusal | undefined> {
    if (!actor.mayPublish) return mayNotPublish()
    return (await this.mayBePublic(base, sql))
      ? undefined
      : refuse('not_allowed', 'Your organization does not allow opening things to the internet. Ask an admin')
  }
  /** Asked again each time a form or a link is opened, as an admin can close them all. */
  mayBePublic(base: string, sql: Sql = this.#db): Promise<boolean> {
    return this.#crowd.mayBePublic(base, sql)
  }

  /** The base as this person may see it. Everything that answers a person or an agent reads it here. */
  async open(actor: Actor, base: string, needs: Role = 'viewer', sql: Sql = this.#db): Promise<OpenBase | Refusal> {
    const role = await this.access(actor, base, needs, sql)
    if (isRefusal(role)) return role
    return this.#seenAs(base, await this.whole(base, sql), actor.person.id, role)
  }
  /** The base for something that needs all of it: how it is built, its history or a copy. */
  async openAll(
    actor: Actor,
    base: string,
    needs: Role,
    what: string,
    sql: Sql = this.#db,
  ): Promise<OpenBase | Refusal> {
    const now = await this.open(actor, base, needs, sql)
    return !isRefusal(now) && now.limited ? notAll(what) : now
  }
  /** Remembers what it worked out for this person last, so the next time only the changes are. */
  #sight(base: string, person: string, role: Role): Sight {
    const key = `${base} ${person}`
    let sight = this.#sights.get(key)
    if (sight?.role !== role) sight = new Sight(person, role)
    this.#sights.delete(key)
    this.#sights.set(key, sight)
    for (const [oldest] of this.#sights) {
      if (this.#sights.size <= sightsAtOnce) break
      this.#sights.delete(oldest)
    }
    return sight
  }
  /**
   * The revision until which something was hidden from this role. What was said and deleted up to there can be
   * about that, also when the rule has gone since, for example with its table.
   */
  async #hiddenUntil(base: string, { role, revision: now }: OpenBase, sql: Sql = this.#db): Promise<number> {
    if (role === 'owner') return 0
    const key = `${base} ${role}`,
      { upTo, until: known } = this.#hidden.get(key) ?? { upTo: 0, until: 0 }
    let until = known
    for (let before = now + 1; before > upTo; ) {
      const row = await sql.one(
        `SELECT content FROM changes WHERE base = $1 AND revision > $2 AND revision < $3 AND content LIKE '%access"%'
         ORDER BY revision DESC LIMIT 1`,
        [base, upTo, before],
      )
      if (row === undefined) break
      const { revision, puts } = changeIn(row)
      if (rulesIn(puts).some((access) => isLimited({ ...emptyBase, tables: { t: { access } as Table } }, role))) {
        until = revision
        break
      }
      before = revision
    }
    this.#hidden.set(key, { upTo: now, until })
    return until
  }

  async list(actor: Actor) {
    const rows = await this.#db.all(
      `SELECT b.id, b.title, b.updated, b.revision, s.role FROM bases b JOIN shares s ON s.base = b.id
       WHERE s.principal = ANY($1) AND b.deleted IS NULL ORDER BY b.updated DESC, b.id`,
      [actor.identity.principals],
    )
    const all = rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      updated: String(row.updated),
      revision: Number(row.revision),
      role: roleIn(row.role),
    }))
    // Somebody can have a base in more than one way. The best one counts.
    const mine = new Map<string, (typeof all)[number]>()
    for (const base of all) {
      const { role } = mine.get(base.id) ?? base
      mine.set(base.id, atLeast(role, base.role) ? { ...base, role } : base)
    }
    return [...mine.values()]
  }
  /** Where a new base of this actor belongs: what they asked for, or their only organization, or nowhere but to them. */
  async #home({ identity }: Actor, { organization: asked, beside }: Place, sql: Sql): Promise<string | null | Refusal> {
    const { organizations } = identity,
      [first] = organizations
    if (beside !== undefined) {
      const there = await this.organization(beside, sql)
      return organizations.some(({ id }) => id === there) ? there : (first?.id ?? null)
    }
    if (asked === undefined && organizations.length > 1)
      return refuse(
        'invalid',
        `Say for which organization: ${organizations.map(({ id, name }) => `${id} (${name})`).join(', ')}`,
      )
    if (asked === undefined) return first?.id ?? null
    return organizations.some(({ id }) => id === asked)
      ? asked
      : refuse('not_allowed', 'You are not in that organization')
  }
  /** `also` is part of the same transaction. */
  async create(
    actor: Actor,
    title: string,
    {
      start = emptyBase,
      also,
      ...place
    }: Place & { readonly start?: Base; readonly also?: (sql: Sql, id: string) => Promise<void> } = {},
  ): Promise<string | Refusal> {
    if (!actor.mayEdit) return refuse('not_allowed', mayOnlyRead)
    const organization = await this.#home(actor, place, this.#db)
    if (isRefusal(organization)) return organization
    const id = newId('a_'),
      now = new Date().toISOString()
    await this.#db.transaction(async (sql) => {
      await sql.run(
        'INSERT INTO bases (id, organization, title, revision, created, updated) VALUES ($1, $2, $3, 0, $4, $4)',
        [id, organization, title, now],
      )
      await this.#open.snapshotIfTime(id, { base: start, revision: 0 }, sql)
      // As part of the organization, so that a base stays with it when this person leaves.
      const owner: Principal =
        organization === null ? `person:${actor.person.id}` : `member:${organization}:${actor.person.id}`
      await sql.run("INSERT INTO shares VALUES ($1, $2, 'owner')", [id, owner])
      await also?.(sql, id)
    })
    return id
  }
  /** Makes a base from a file that some server exported. */
  async createFrom(
    actor: Actor,
    file: unknown,
    { title, ...place }: Place & { readonly title?: string | undefined } = {},
  ): Promise<string | Refusal> {
    const { id, name } = actor.person,
      read = baseFromFile(file, actor.shownAs === name ? id : actor.shownAs)
    return isRefusal(read) ? read : this.create(actor, title ?? read.title, { ...place, start: read.base })
  }
  /** A copy starts quiet: its forms are closed, its workflows are off, nothing fills it and nobody has commented. */
  async duplicate(actor: Actor, base: string, title: string): Promise<string | Refusal> {
    const now = await this.openAll(actor, base, 'viewer', 'you cannot copy it. Ask an owner')
    if (isRefusal(now)) return now
    const from = now.base
    const start: Base = {
      ...from,
      comments: {},
      tables: withoutSources(from.tables),
      forms: Object.fromEntries(Object.entries(from.forms).map(([id, form]) => [id, { ...form, open: false }])),
      workflows: Object.fromEntries(Object.entries(from.workflows).map(([id, one]) => [id, { ...one, on: false }])),
    }
    return this.create(actor, title, {
      ...{ beside: base, start },
      also: async (sql, copy) => {
        await this.#files.share(sql, base, copy, start as unknown as Json)
        // Its records can still name them.
        await sql.run('INSERT INTO crowd SELECT $1, person, name, NULL FROM crowd WHERE base = $2 AND person <> $3', [
          copy,
          base,
          actor.person.id,
        ])
      },
    })
  }
  /** Changes something about a base that is not in it, and tells everybody. */
  #change<T>(base: string, kind: 'renamed' | 'shared' | 'deleted', change: (sql: Sql) => Promise<T>): Promise<T> {
    return this.#turns.take(base, async () => {
      const done = await this.#turns.transaction(base, change)
      if (isRefusal(done)) return done
      if (kind === 'deleted') this.#open.close(base)
      await this.#tell(base, { kind })
      return done
    })
  }
  rename(actor: Actor, base: string, title: string): Promise<Refusal | undefined> {
    return this.#change(base, 'renamed', async (sql) => {
      const may = await this.openAll(actor, base, 'editor', 'you cannot rename it. Ask an owner', sql)
      if (isRefusal(may)) return may
      await sql.run('UPDATE bases SET title = $1 WHERE id = $2', [title, base])
      return undefined
    })
  }
  delete(actor: Actor, base: string): Promise<Refusal | undefined> {
    return this.#change(base, 'deleted', async (sql) => {
      const may = await this.access(actor, base, 'owner', sql)
      if (isRefusal(may)) return may
      await sql.run('UPDATE bases SET deleted = $1 WHERE id = $2', [new Date().toISOString(), base])
      return undefined
    })
  }
  async deleted(actor: Actor, sql: Sql = this.#db) {
    const rows = await sql.all(
      `SELECT DISTINCT b.id, b.title, b.deleted FROM bases b JOIN shares s ON s.base = b.id
       WHERE s.principal = ANY($1) AND s.role = 'owner' AND b.deleted IS NOT NULL ORDER BY b.deleted DESC, b.id`,
      [actor.identity.principals],
    )
    return rows.map((row) => ({ id: String(row.id), title: String(row.title), deleted: String(row.deleted) }))
  }
  bringBack(actor: Actor, base: string): Promise<Refusal | undefined> {
    return this.#change(base, 'renamed', async (sql) => {
      if (!(await this.deleted(actor, sql)).some(({ id }) => id === base)) return notThere()
      await sql.run('UPDATE bases SET deleted = NULL WHERE id = $1', [base])
      return undefined
    })
  }

  /** Everybody this base can name. The editor, the edits and the agents all get people from here. */
  people(base: string): Promise<readonly KnownPerson[]> {
    return this.#crowd.people(base)
  }
  shares(base: string): Promise<Share[]> {
    return this.#crowd.shares(base)
  }
  share(base: string, { principal, role }: Share, check: Check): Promise<void> {
    return this.#keepingAnOwner(base, check, (sql) =>
      sql.run(
        'INSERT INTO shares VALUES ($1, $2, $3) ON CONFLICT (base, principal) DO UPDATE SET role = excluded.role',
        [base, principal, role],
      ),
    )
  }
  unshare(base: string, principal: Principal, check: Check): Promise<void> {
    return this.#keepingAnOwner(base, check, (sql) =>
      sql.run('DELETE FROM shares WHERE base = $1 AND principal = $2', [base, principal]),
    )
  }
  #keepingAnOwner(base: string, check: Check, change: (sql: Sql) => Promise<unknown>): Promise<void> {
    return this.#change(base, 'shared', async (sql) => {
      check(await this.#crowd.shares(base, sql))
      await change(sql)
      if (!(await this.#crowd.shares(base, sql)).some(({ role }) => role === 'owner'))
        throw new AccessError('conflict', 'Somebody has to own it. Make another person owner first.')
    })
  }
  /** Null if the base belongs to one person alone. */
  async organization(base: string, sql: Sql = this.#db): Promise<string | null> {
    const id = (await sql.one('SELECT organization FROM bases WHERE id = $1', [base]))?.organization
    return typeof id === 'string' ? id : null
  }
  async title(base: string): Promise<string> {
    return String((await this.#db.one('SELECT title FROM bases WHERE id = $1', [base]))?.title)
  }

  /** What a page is told first about a base, and again when that is different. */
  async about(base: string): Promise<(role: Role) => LiveEvent> {
    const title = await this.title(base),
      whole = await this.whole(base)
    return (role) => ({ kind: 'base', title, role, limited: isLimited(whole.base, role) })
  }

  /** Keeps a file for this base. A change can then put it in a comment or, if an editor makes it, in a record. */
  async addFile(actor: Actor, base: string, name: string, content: Uint8Array): Promise<HeldFile | Refusal> {
    const may = await this.access(actor, base, 'commenter')
    return isRefusal(may) ? may : this.#files.add(base, actor.person.id, name, content)
  }
  /** A file belongs to one base, and only people who can open that base, and see where the file is in it, get it. */
  async readFile(actor: Actor, base: string, id: string) {
    const now = await this.open(actor, base)
    if (isRefusal(now)) return now
    const kept = await this.#files.find(base, id)
    if (kept === undefined || !(await this.#seesFile(actor, base, now, id, this.#db)))
      return refuse('not_there', 'There is no such file in this base')
    return { ...kept, content: () => this.#files.content(kept) }
  }
  async #seesFile(actor: Actor, base: string, { base: seen, limited }: OpenBase, id: string, sql: Sql) {
    return !limited || hasFile(seen, id) || (await this.#files.isNewOf(base, id, actor.person.id, sql))
  }

  /**
   * All of a base, also what not everybody may see. Only for forms, workflows and storage, which act for nobody.
   * What answers somebody uses open.
   */
  async whole(base: string, sql: Sql = this.#db): Promise<Held> {
    const held = await this.#open.read(base, sql, 'any')
    if (held === undefined) throw new Error('This base is not there')
    return held
  }
  /** A base that is not deleted, for forms, which need no account. */
  wholeOpen(base: string, sql: Sql = this.#db): Promise<Held | undefined> {
    return this.#open.read(base, sql, 'not deleted')
  }
  /** What somebody's page has to hear when it has the base at this revision. */
  async missed(actor: Actor, base: string, revision: number): Promise<readonly LiveEvent[]> {
    const now = await this.open(actor, base)
    if (isRefusal(now) || now.revision <= revision) return []
    const missed = await this.#open.changesAfter(base, revision, this.#db, now.revision),
      { base: whole } = await this.whole(base)
    // What the changes in between looked like to them is not known any more.
    const isUnsure =
      now.limited ||
      (await this.#hiddenUntil(base, now)) > revision ||
      missed.some(({ puts }) => isAboutOthersViews(puts, actor.person.id, whole))
    return isUnsure ? [{ kind: 'anew', revision: now.revision }] : missed.map((change) => ({ kind: 'changed', change }))
  }
  async history(actor: Actor, base: string, before = Number.MAX_SAFE_INTEGER, limit = 50) {
    const now = await this.openAll(
      ...([actor, base, 'viewer', 'you cannot read its history. The history of a record is there'] as const),
    )
    if (isRefusal(now)) return now
    const { base: whole } = await this.whole(base)
    const rows = await this.#db.all(
      'SELECT content FROM changes WHERE base = $1 AND revision < $2 AND revision > $3 ORDER BY revision DESC LIMIT $4',
      [base, Math.min(before, now.revision + 1), await this.#hiddenUntil(base, now), limit],
    )
    return rows.map((row) => {
      const { puts, session: _session, changeId: _changeId, ...said } = changeIn(row)
      const isPersonal =
        puts.every(({ at }) => /^tables\/[^/]+\/views\//.test(at)) &&
        isAboutOthersViews(puts, actor.person.id, now.base, whole)
      return isPersonal ? { ...said, says: 'Changed a personal view' } : said
    })
  }

  /** Named edits, from a page or an agent. They are refused where they meet a change that the author had not seen. */
  async outcome(actor: Actor, base: string, intent: string) {
    const allowed = await this.access(actor, base, 'commenter')
    if (isRefusal(allowed)) return allowed
    const row = await this.#db.one(
      `SELECT c.id, c.revision FROM edit_receipts r JOIN changes c ON c.base = r.base AND c.revision = r.revision
       WHERE r.base = $1 AND r.actor = $2 AND r.connection = $3 AND r.intent = $4`,
      [base, actor.person.id, connectionOf(actor), intent],
    )
    if (!row) return refuse('not_there', 'No visible outcome for this operation')
    return { change: String(row.id), revision: Number(row.revision), status: 'committed' }
  }

  edit(
    actor: Actor,
    base: string,
    sent: {
      changeId: string
      says: string
      session: string
      edits: readonly RawEdit[]
      baseRevision: number
      operation?: Operation
    },
  ): Promise<Change | Refusal> {
    return this.#as(actor, base, sent, async (whole, now, sql) => {
      const { role: may, limited } = now
      const context = () => ({
        id: idsFrom(sent.changeId),
        by: actor.person.id,
        byName: actor.shownAs,
        isOwner: may === 'owner',
        now: new Date().toISOString(),
      })
      const both = { whole, seen: now.base },
        asked = limited ? limitedRequest(both, sent.edits, context(), may) : requestIn(both, sent.edits, context, may)
      if (isRefusal(asked))
        return asked.refused === 'no_change' && sent.baseRevision < now.revision
          ? refuse(
              'no_change',
              `${asked.message}, but the base has changed since revision ${sent.baseRevision}. Look at it again first`,
            )
          : asked
      const done = asked.whole ?? asked.seen,
        // Whoever names a file that they cannot see gets the same answer as for one that is not there.
        named = limited ? filesNamed(asked.seen.puts.map(({ after }) => after)) : []
      for (const { id, name } of named) if (!(await this.#seesFile(actor, base, now, id, sql))) return notAdded(name)
      const nobody = await this.#strangers(sql, base, now.base, asked.seen)
      if (nobody !== undefined) return refuse('not_there', `There is no ${nobody} in this base to mention`)
      const since = await this.#open.changesAfter(base, sent.baseRevision, sql, now.revision)
      const met = since.find(
        (change) => (actor.via === 'agent' || change.session !== sent.session) && meet(done.puts, change.puts),
      )
      return met === undefined
        ? done
        : refuse(
            'changed_since',
            `${limited ? 'Somebody' : met.byName} changed this in the meantime. Look at it again first`,
          )
    })
  }
  undo(actor: Actor, base: string, sent: { changeId: string; session: string; undoes: string }) {
    return this.#as(actor, base, { ...sent, says: 'Undo' }, async (whole, { base: seen, role: may, limited }, sql) => {
      if (!atLeast(may, 'commenter')) return refuse('not_allowed', 'You can only look at this base')
      const row = await sql.one('SELECT content FROM changes WHERE base = $1 AND id = $2', [base, sent.undoes]),
        change = row === undefined ? undefined : changeIn(row)
      if (change === undefined) return refuse('not_there', 'There is no such change')
      if (change.by !== actor.person.id && limited)
        return refuse('not_allowed', 'You can undo only what you changed yourself')
      if (change.by !== actor.person.id)
        return refuse('not_allowed', `${change.byName} made this change. You can undo your own`)
      // Somebody who may only comment now can still have edits from before.
      if (!atLeast(may, 'editor') && change.puts.some(({ at }) => !at.startsWith('comments/')))
        return refuse('not_allowed', `You are ${may} of this base, and this needs editor`)
      if (limited) {
        const sight = this.#sight(base, actor.person.id, may)
        return limitedUndo({ whole, seen }, change, (then) => sight.of(then), actor.person.id, may)
      }
      return withSameRules(may, whole, undoOf(whole, change))
    })
  }
  /** Somebody mentioned in a new or changed comment who is not a member. Those who have left may stay in old text. */
  async #strangers(sql: Sql, base: string, before: Base, { base: after, puts }: Done): Promise<string | undefined> {
    const comments = new Set(puts.flatMap(({ at }) => (at.startsWith('comments/') ? [at.split('/')[1] ?? ''] : [])))
    const named = [...comments].flatMap((id) => {
      const old = mentionsIn(before.comments[id]?.text ?? '')
      return mentionsIn(after.comments[id]?.text ?? '').filter((person) => !old.includes(person))
    })
    if (named.length === 0) return undefined
    const roles = await this.#crowd.rolesOf(base, named, sql)
    return named.find((person) => !roles.has(person))
  }
  /** What changed in one record, newest first. `next` is for the changes before these. */
  async recordHistory(
    actor: Actor,
    base: string,
    { table: name, record, before, limit = 50 }: RecordAsked,
  ): Promise<{ readonly changes: readonly RecordChange[]; readonly next?: number } | Refusal> {
    const open = await this.open(actor, base)
    if (isRefusal(open)) return open
    const { base: now, revision, limited } = open,
      table = find('table', now.tables, name)
    if (isRefusal(table)) return table
    const until = await this.#hiddenUntil(base, open)
    if ((limited || until > 0) && table.records[record] === undefined)
      return refuse('not_there', `There is no record ${record} in ${table.name}`)
    const found = await this.#trail.changesOf(base, revision, table.id, record, before, limit),
      changes = found.flatMap((change) => {
        const isOpen = !limited && change.revision > until
        return (
          recordChange(
            now,
            table,
            record,
            isOpen ? change : seenInHistory(change, now, table.id, record, actor.person.id),
          ) ?? []
        )
      })
    if (changes.length === 0 && before === undefined && table.records[record] === undefined)
      return refuse('not_there', `There is no record ${record} in ${table.name}`)
    const last = found.at(-1)
    return {
      changes,
      ...(found.length < limit || last === undefined ? {} : { next: last.revision }),
    }
  }
  /** What was deleted in the last 30 days and is still gone, newest first. */
  async trash(actor: Actor, base: string, after = 0, limit = 100) {
    const open = await this.openAll(actor, base, 'viewer', 'you cannot look into its trash. Ask an owner')
    if (isRefusal(open)) return open
    const { base: now } = open,
      reader = this.#trail.reader(base),
      all = (await this.#gone(actor, base, open, reader)).filter(({ place }) => isGone(now, place)),
      shown = all.slice(after, after + limit).map((one) => {
        const home = one.place.split('/').slice(0, 2).join('/')
        return { ...one, home, table: all.find(({ place }) => place === home && place !== one.place) }
      })
    await reader.load(shown.flatMap(({ revision, table }) => [revision, ...(table ? [table.revision] : [])]))
    const items = shown.map(({ place, revision, at, home, table }) => {
      const { byName, puts } = reader.change(revision)
      const of =
        table === undefined
          ? undefined
          : ((wasAt(reader.change(table.revision).puts, home) as unknown as Table | null) ?? undefined)
      return { item: place, ...trashName(now, { place, puts }, of), byName, at }
    })
    return { items, count: all.length, ...(after + limit < all.length ? { next: after + limit } : {}) }
  }
  /** What was deleted since everything was open to this person, without the personal views of others. */
  async #gone(actor: Actor, base: string, open: OpenBase, reader: Reader, sql?: Transaction): Promise<readonly Gone[]> {
    const until = await this.#hiddenUntil(base, open, sql),
      gone = (await this.#trail.gone(base, open.revision, sql)).filter(({ revision }) => revision > until),
      isView = ({ place }: Gone) => place.includes('/views/')
    await reader.load(gone.filter(isView).map(({ revision }) => revision))
    return gone.filter(
      (one) => !isView(one) || !isTheirs(wasAt(reader.change(one.revision).puts, one.place), actor.person.id),
    )
  }
  /** Puts things from the trash back, as one new change that can be undone. It sets off no workflows. */
  async bringBackFromTrash(
    actor: Actor,
    base: string,
    { items, changeId, session }: { items: readonly string[]; changeId: string; session: string },
  ): Promise<{ readonly change: Change; readonly missing: readonly string[] } | Refusal> {
    let missing: readonly string[] = []
    const change = await this.#as(
      actor,
      base,
      { changeId, session, says: 'Bring back from the trash', undoes: 'trash' },
      async (now, open, sql) => {
        if (!atLeast(open.role, 'editor')) return refuse('not_allowed', 'Only editors can bring things back')
        if (open.limited) return notAll('you cannot bring things back. Ask an owner')
        const wanted = new Set(items),
          reader = this.#trail.reader(base, sql)
        const found = (await this.#gone(actor, base, open, reader, sql)).filter(({ place }) => wanted.has(place))
        if (found.length < wanted.size)
          return refuse('not_there', 'That is not in the trash. It keeps things for 30 days')
        await reader.load(found.map(({ revision }) => revision))
        const done = broughtBack(
          now,
          found.map(({ place, revision }) => ({ place, puts: reader.change(revision).puts })),
        )
        if (!isRefusal(done)) missing = done.missing
        return done
      },
    )
    return isRefusal(change) ? change : { change, missing }
  }
  /** Puts the base back as it was, as one new change that can be undone. */
  restore(actor: Actor, base: string, revision: number, changeId: string): Promise<Change | Refusal> {
    const sent = { changeId, session: 'restore', says: `Restore version ${revision}`, undoes: `revision ${revision}` }
    return this.#as(actor, base, sent, async (now, open, sql) => {
      const { role: may, limited } = open
      if (!atLeast(may, 'editor')) return refuse('not_allowed', 'Only editors can restore an earlier version')
      if (limited || revision < (await this.#hiddenUntil(base, open, sql)))
        return notAll('you cannot restore this version. Ask an owner')
      const puts: Put[] = []
      let back = now
      for (const change of (await this.#open.changesAfter(base, revision, sql, open.revision)).toReversed()) {
        const done = takenBack(back, change)
        if (isRefusal(done)) return done
        puts.push(...done.puts)
        back = done.base
      }
      return puts.length === 0
        ? refuse('invalid', 'The base is at this version already')
        : withSameRules(may, now, { base: back, puts })
    })
  }

  async #as(
    actor: Actor,
    base: string,
    said: Said & { readonly session: string },
    /** Gets all of the base, and the base as the person sees it. Gives the steps for all of it. */
    make: (whole: Base, now: OpenBase, sql: Transaction) => Made | Promise<Made>,
  ): Promise<Change | Refusal> {
    const may = await this.access(actor, base, 'commenter')
    if (isRefusal(may)) return may
    const { id } = actor.person,
      author = { by: id, byName: actor.shownAs, via: actor.via, session: said.session },
      changes: Saved[] = []
    const done = await this.alone(
      base,
      ({ write }) =>
        write(author, { ...said, connection: connectionOf(actor) }, async ({ base: whole }, sql) => {
          const now = await this.open(actor, base, 'viewer', sql)
          if (isRefusal(now)) return now
          const done = await make(whole, now, sql)
          return isRefusal(done) ? done : ((await mayShow({ sql, bases: this }, actor, base, whole, done.base)) ?? done)
        }),
      changes,
    )
    if (isRefusal(done)) return done
    const [saved] = changes
    if (saved !== undefined) return this.#seenBy(this.#sight(base, id, may), saved)
    // It was made before, and is asked for again.
    const now = await this.whole(base)
    let after = now.base
    for (const later of (await this.#open.changesAfter(base, done.revision, this.#db, now.revision)).toReversed())
      after = before(after, later)
    return this.#seenBy(new Sight(id, may), { change: done, before: before(after, done), after })
  }
  #seenBy(sight: Sight, { change, before, after }: Saved): Change {
    const both = (whole: Base): Both => ({ whole, seen: sight.of(whole) })
    return seenChange(change, both(before), both(after), sight)
  }
  /** What a page of this person is told about a change. */
  #news(base: string, person: string, role: Role, saved: Saved): LiveEvent {
    const { change, before, after } = saved,
      [was, is] = [isLimited(before, role), isLimited(after, role)]
    // With other rules it is another base for them.
    if (was !== is || ((was || is) && change.puts.some(({ at }) => at.endsWith('/access'))))
      return { kind: 'anew', revision: change.revision }
    return { kind: 'changed', change: this.#seenBy(this.#sight(base, person, role), saved) }
  }
  /** Saves one change and tells everybody. The same changeId from the same author happens once. */
  write(author: Author, base: string, said: Said, make: Make): Promise<Change | Refusal> {
    return this.alone(base, ({ write }) => write(author, said, make))
  }
  /**
   * Takes a turn with the base. Whatever is saved in it is told once all of it is certain, and before the next turn.
   * Then follows what a change sets off, which takes turns of its own. `saved` gets the changes.
   */
  async alone<T>(base: string, work: (turn: Turn) => Promise<T>, saved: Saved[] = []): Promise<T> {
    const thens: Then[] = []
    const done = await this.#turns.take(base, async () => {
      const done = await this.#turns.transaction(base, (sql) =>
        work({ sql, write: (author, said, make) => this.#save(sql, base, { ...said, author }, make, saved, thens) }),
      )
      for (const one of saved) {
        this.#open.keep(base, { base: one.after, revision: one.change.revision })
        await this.#tell(base, { kind: 'changed', news: this.#newsOf(base, one) })
      }
      return done
    })
    for (const then of thens) await then()
    return done
  }
  #newsOf(base: string, saved: Saved): News {
    const told = new Map<string, LiveEvent>()
    return (person, role) => {
      const key = `${person} ${role}`,
        event = told.get(key) ?? this.#news(base, person, role, saved)
      told.set(key, event)
      return event
    }
  }
  async #save(
    sql: Transaction,
    base: string,
    { author, changeId, says, undoes, operation, connection = '' }: Said & { readonly author: Author },
    make: Make,
    saved: Saved[],
    thens: Then[],
  ): Promise<Change | Refusal> {
    if (operation) {
      const receipt = await sql.one(
        `SELECT r.fingerprint, c.content FROM edit_receipts r JOIN changes c ON c.base = r.base AND c.revision = r.revision
         WHERE r.base = $1 AND r.actor = $2 AND r.connection = $3 AND r.intent = $4`,
        [base, author.by, connection, operation.intent],
      )
      if (receipt)
        return receipt.fingerprint === operation.fingerprint
          ? changeIn(receipt)
          : refuse('changed_since', 'Operation key already used with different input')
    }
    const earlier = await sql.one('SELECT content FROM changes WHERE base = $1 AND by = $2 AND change_id = $3', [
      ...[base, author.by, changeId],
    ])
    if (earlier !== undefined) return changeIn(earlier)
    const held = await this.whole(base, sql),
      made = await make(held, sql)
    if (isRefusal(made)) return made
    const count = Object.values(made.base.tables).reduce((sum, table) => sum + Object.keys(table.records).length, 0)
    if (count > mostRecords) return refuse('too_large', `A base holds at most ${mostRecords} records`)
    const wrong = await this.#files.allow(sql, base, made.puts)
    if (wrong !== undefined) return wrong
    const change: Change = {
      id: newId('h_'),
      revision: held.revision + 1,
      changeId,
      ...author,
      at: new Date().toISOString(),
      ...(undoes === undefined ? {} : { undoes }),
      says,
      puts: made.puts,
    }
    const { id, revision, at } = change
    await sql.run('INSERT INTO changes VALUES ($1, $2, $3, $4, $5, $6)', [
      ...[base, revision, id, changeId, author.by, JSON.stringify(change)],
    ])
    if (operation)
      await sql.run('INSERT INTO edit_receipts VALUES ($1, $2, $3, $4, $5, $6)', [
        ...[base, author.by, connection, operation.intent, operation.fingerprint, revision],
      ])
    await sql.run('UPDATE bases SET revision = $1, updated = $2 WHERE id = $3', [revision, at, base])
    await this.#open.snapshotIfTime(base, { base: made.base, revision }, sql)
    for (const watcher of this.#watchers) {
      const then = await watcher(sql, base, change, held.base, made.base)
      if (then !== undefined) thens.push(then)
    }
    saved.push({ change, before: held.base, after: made.base })
    return change
  }
}
interface Saved {
  readonly change: Change
  readonly before: Base
  readonly after: Base
}
/** The base before the last change of it. */
function before(base: Base, { id, puts }: Change): Base {
  const back = apply(base, inverse(puts))
  if (isRefusal(back)) throw new Error(`Change ${id} does not fit its base`)
  return back
}
/** Edits of somebody who sees everything but the personal views of others. */
function requestIn(
  { whole, seen }: Both,
  edits: readonly RawEdit[],
  context: () => Parameters<typeof request>[2],
  role: Role,
): { readonly seen: Done; readonly whole?: undefined } | Refusal {
  const isPart = whole !== seen
  // On what they see first, so that they cannot reach the others, and hear nothing of them.
  if (isPart && edits.some(({ edit }) => edit.endsWith('View'))) {
    const no = request(seen, edits, context(), role)
    if (isRefusal(no)) return no
  }
  const done = request(whole, edits, context(), role)
  if (!isRefusal(done)) return { seen: done }
  const no = isPart ? request(seen, edits, context(), role) : done
  return isRefusal(no) ? no : done
}
/** Only an owner may change who sees what, also when that is part of going back. */
const withSameRules = (role: Role, before: Base, done: Done | Refusal): Done | Refusal =>
  isRefusal(done) || role === 'owner' || sameRules(before, done.base)
    ? done
    : refuse('not_allowed', 'This would change who sees or changes what, and only an owner can')
const rulesIn = (puts: readonly Put[]): readonly NonNullable<Table['access']>[] =>
  puts.flatMap(({ at, before, after }) =>
    [before, after].flatMap((one) => {
      const part = one as unknown as Table | null,
        access = at.endsWith('/access')
          ? (one as unknown as Table['access'] | null)
          : /^tables\/[^/]+$/.test(at)
            ? part?.access
            : null
      return access ?? []
    }),
  )
const isTheirs = (view: unknown, person: string): boolean => {
  const owner = (view as { readonly owner?: string } | null)?.owner
  return owner !== undefined && owner !== person
}
const isGone = (base: Base, place: string): boolean => {
  const [, table = '', part, id = ''] = place.split('/'),
    now = base.tables[table]
  return (part === undefined ? now : now?.[part as 'records' | 'fields' | 'views'][id]) === undefined
}
