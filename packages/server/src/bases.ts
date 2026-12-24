import {
  apply,
  atLeast,
  type Base,
  type Both,
  baseFromFile,
  base as baseShape,
  broughtBack,
  type Change,
  type Done,
  emptyBase,
  filesNamed,
  find,
  idsFrom,
  inverse,
  isAboutOthersViews,
  isLimited,
  isRefusal,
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
  readChange,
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
import { z } from 'zod'
import { type Files, hasFile, notAdded } from './files.ts'
import type { Actor } from './people.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'
import { Trail } from './trail.ts'

interface Held {
  readonly base: Base
  readonly revision: number
}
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
interface Said {
  readonly changeId: string
  readonly says: string
  readonly undoes?: string
}
/** The places in the trash that somebody wants back. */
export const trashItems = z.array(z.string().max(200)).min(1).max(1_000)
export interface RecordAsked {
  readonly table: string
  readonly record: string
  /** Only changes before this revision. */
  readonly before?: number | undefined
  readonly limit?: number | undefined
}
/** What a change looks like depends on who looks. */
type ForEach = (person: string) => LiveEvent
type Listener = (base: string, event: LiveEvent | ForEach, only?: string) => void
/** Told after a change is saved, with the base before and after it. */
type Watcher = (base: string, change: Change, before: Base, after: Base) => void

/** Changes between two saved snapshots. Opening a base plays at most this many again. */
const snapshotEvery = 50
const openAtOnce = 50,
  sightsAtOnce = 1_000
const mostRecords = 100_000
const role = z.enum(roles)
const notThere = () => refuse('not_there', 'There is no such base, or you have no access to it')
const notAll = (what: string) => refuse('not_allowed', `Not all of this base is open to you, so ${what}`)
/** People are looked up each time, so their names are not saved with the base. */
const bytesOf = ({ people: _people, ...base }: Base): Uint8Array => new TextEncoder().encode(JSON.stringify(base))

export class Bases {
  readonly #store: Store
  readonly #files: Files
  readonly #trail: Trail
  readonly #open = new Map<string, Held>()
  readonly #sights = new Map<string, Sight>()
  readonly #hidden = new Map<string, { readonly upTo: number; readonly until: number }>()
  readonly #listeners = new Set<Listener>()
  readonly #watchers = new Set<Watcher>()
  constructor(store: Store, files: Files) {
    this.#store = store
    this.#files = files
    this.#trail = new Trail(store)
  }
  readonly listen = (listener: Listener): void => {
    this.#listeners.add(listener)
  }
  readonly watch = (watcher: Watcher): void => {
    this.#watchers.add(watcher)
  }
  #tell(base: string, event: LiveEvent | ForEach, only?: string): void {
    for (const listener of this.#listeners) listener(base, event, only)
  }

  roleOf(base: string, person: string): Role | undefined {
    const row = this.#store.one(
      'SELECT m.role FROM members m JOIN bases b ON b.id = m.base WHERE m.base = ? AND m.person = ? AND b.deleted IS NULL',
      base,
      person,
    )
    return row === undefined ? undefined : role.parse(row['role'])
  }
  /** The base as somebody sees it now, without them asking: for what they are told. */
  seen(base: string, person: string): OpenBase | undefined {
    const role = this.roleOf(base, person)
    if (role === undefined) return undefined
    const { base: whole, revision } = this.whole(base)
    return { base: this.#sight(base, person, role).of(whole), revision, role, limited: isLimited(whole, role) }
  }
  /** What the actor may do here, or why they may not. */
  access(actor: Actor, base: string, needs: Role = 'viewer'): Role | Refusal {
    const has = this.roleOf(base, actor.person.id)
    if (has === undefined) return notThere()
    if (!atLeast(has, needs)) return refuse('not_allowed', `You are ${has} of this base, and this needs ${needs}`)
    if (needs !== 'viewer' && !actor.mayEdit) return refuse('not_allowed', 'This key is for reading only')
    return has
  }

  /** The base as this person may see it. Everything that answers a person or an agent reads it here. */
  open(actor: Actor, base: string, needs: Role = 'viewer'): OpenBase | Refusal {
    const role = this.access(actor, base, needs)
    if (isRefusal(role)) return role
    return this.seen(base, actor.person.id) ?? notThere()
  }
  /** The base for something that needs all of it: how it is built, its history or a copy. */
  openAll(actor: Actor, base: string, needs: Role, what: string): OpenBase | Refusal {
    const now = this.open(actor, base, needs)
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
  #hiddenUntil(base: string, role: Role): number {
    if (role === 'owner') return 0
    const key = `${base} ${role}`,
      { upTo, until: known } = this.#hidden.get(key) ?? { upTo: 0, until: 0 },
      now = Number(this.#store.one('SELECT revision FROM bases WHERE id = ?', base)?.['revision'])
    let until = known
    for (let before = now + 1; before > upTo; ) {
      const row = this.#store.one(
        `SELECT content FROM changes WHERE base = ? AND revision > ? AND revision < ? AND content LIKE '%access"%'
         ORDER BY revision DESC LIMIT 1`,
        base,
        upTo,
        before,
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

  list(actor: Actor) {
    return this.#store
      .all(
        `SELECT b.id, b.title, b.updated, b.revision, m.role FROM bases b JOIN members m ON m.base = b.id
         WHERE m.person = ? AND b.deleted IS NULL ORDER BY b.updated DESC`,
        actor.person.id,
      )
      .map((row) => ({
        id: String(row['id']),
        title: String(row['title']),
        updated: String(row['updated']),
        revision: Number(row['revision']),
        role: role.parse(row['role']),
      }))
  }
  create(actor: Actor, title: string, start: Base = emptyBase): string | Refusal {
    if (!actor.mayEdit) return refuse('not_allowed', 'This key is for reading only')
    const id = newId('a_'),
      now = new Date().toISOString()
    this.#store.together(() => {
      this.#store.run('INSERT INTO bases VALUES (?, ?, 0, ?, 0, ?, ?, NULL)', id, title, bytesOf(start), now, now)
      this.#store.run("INSERT INTO members VALUES (?, ?, 'owner')", id, actor.person.id)
    })
    return id
  }
  /** Makes a base from a file that some server exported. */
  createFrom(actor: Actor, file: unknown, title?: string): string | Refusal {
    const { id, name } = actor.person,
      read = baseFromFile(file, actor.shownAs === name ? id : actor.shownAs)
    return isRefusal(read) ? read : this.create(actor, title ?? read.title, read.base)
  }
  /** A copy starts quiet: its forms are closed, its workflows are off, nothing fills it and nobody has commented. */
  duplicate(actor: Actor, base: string, title: string): string | Refusal {
    const now = this.openAll(actor, base, 'viewer', 'you cannot copy it. Ask an owner')
    if (isRefusal(now)) return now
    const from = now.base
    const start: Base = {
      ...from,
      comments: {},
      tables: withoutSources(from.tables),
      forms: Object.fromEntries(Object.entries(from.forms).map(([id, form]) => [id, { ...form, open: false }])),
      workflows: Object.fromEntries(Object.entries(from.workflows).map(([id, one]) => [id, { ...one, on: false }])),
    }
    return this.#store.together(() => {
      const copy = this.create(actor, title, start)
      if (isRefusal(copy)) return copy
      this.#files.share(base, copy, start)
      for (const { id } of this.people(base)) if (id !== actor.person.id) this.#noteLeft(copy, id)
      return copy
    })
  }
  rename(actor: Actor, base: string, title: string): Refusal | undefined {
    const may = this.openAll(actor, base, 'editor', 'you cannot rename it. Ask an owner')
    if (isRefusal(may)) return may
    this.#store.run('UPDATE bases SET title = ? WHERE id = ?', title, base)
    this.#tellMembers(base)
    return undefined
  }
  #tellMembers(base: string): void {
    for (const { id, role } of this.members(base)) this.#tell(base, this.about(base, role), id)
  }
  delete(actor: Actor, base: string): Refusal | undefined {
    const may = this.access(actor, base, 'owner')
    if (isRefusal(may)) return may
    this.#store.run('UPDATE bases SET deleted = ? WHERE id = ?', new Date().toISOString(), base)
    this.#close(base)
    this.#tell(base, { kind: 'closed', why: 'deleted' })
    return undefined
  }
  deleted(actor: Actor) {
    return this.#store
      .all(
        `SELECT b.id, b.title, b.deleted FROM bases b JOIN members m ON m.base = b.id
         WHERE m.person = ? AND m.role = 'owner' AND b.deleted IS NOT NULL ORDER BY b.deleted DESC`,
        actor.person.id,
      )
      .map((row) => ({ id: String(row['id']), title: String(row['title']), deleted: String(row['deleted']) }))
  }
  bringBack(actor: Actor, base: string): Refusal | undefined {
    if (!this.deleted(actor).some(({ id }) => id === base)) return notThere()
    this.#store.run('UPDATE bases SET deleted = NULL WHERE id = ?', base)
    this.#tellMembers(base)
    return undefined
  }

  members(base: string) {
    return this.#store
      .all(
        'SELECT p.id, p.name, p.email, m.role FROM members m JOIN people p ON p.id = m.person WHERE m.base = ? ORDER BY p.name',
        base,
      )
      .map((row) => ({
        id: String(row['id']),
        name: String(row['name']),
        email: String(row['email']),
        role: role.parse(row['role']),
      }))
  }
  /**
   * Everybody this base can name: who has it, and who had it once. The editor, the edits and the agents all get
   * people from here, so another source of people replaces only this.
   */
  people(base: string): readonly KnownPerson[] {
    return this.#store
      .all(
        `SELECT p.id, p.name, m.person IS NULL AS gone FROM people p LEFT JOIN members m ON m.person = p.id AND m.base = ?
         WHERE m.person IS NOT NULL OR p.id IN (SELECT person FROM left_people WHERE base = ?) ORDER BY p.name, p.id`,
        base,
        base,
      )
      .map((row) => ({
        id: String(row['id']),
        name: String(row['name']),
        ...(row['gone'] === 1 ? { gone: true } : {}),
      }))
  }
  #noteLeft(base: string, person: string): void {
    this.#store.run('INSERT OR IGNORE INTO left_people VALUES (?, ?)', base, person)
  }
  /** Gives, changes or takes away somebody's access. A base always keeps an owner. */
  setMember(actor: Actor, base: string, person: string, next: Role | undefined): Refusal | undefined {
    return this.#store.together(() => {
      const leaving = next === undefined && person === actor.person.id
      const may = this.access(actor, base, leaving ? 'viewer' : 'owner')
      if (isRefusal(may)) return may
      const owners = this.members(base).filter((member) => member.role === 'owner')
      if (next !== 'owner' && owners.length === 1 && owners[0]?.id === person)
        return refuse('invalid', 'Make somebody else an owner first')
      if (next === undefined) {
        if (this.#store.run('DELETE FROM members WHERE base = ? AND person = ?', base, person) > 0)
          this.#noteLeft(base, person)
      } else this.#store.run('INSERT OR REPLACE INTO members VALUES (?, ?, ?)', base, person, next)
      // An invitation from before would let somebody back in, or give them another role.
      this.#store.run(
        'DELETE FROM invites WHERE base = ? AND email = (SELECT email FROM people WHERE id = ?)',
        base,
        person,
      )
      this.#tell(base, next === undefined ? { kind: 'closed', why: 'no_access' } : this.about(base, next), person)
      return undefined
    })
  }
  title(base: string): string {
    return String(this.#store.one('SELECT title FROM bases WHERE id = ?', base)?.['title'])
  }

  /** What a page is told first about a base, and again when that is different. */
  about(base: string, role: Role): LiveEvent {
    return { kind: 'base', title: this.title(base), role, limited: isLimited(this.whole(base).base, role) }
  }

  /** Keeps a file for this base. A change can then put it in a comment or, if an editor makes it, in a record. */
  addFile(actor: Actor, base: string, name: string, content: Uint8Array) {
    const may = this.access(actor, base, 'commenter')
    return isRefusal(may) ? may : this.#files.add(base, actor.person.id, name, content)
  }
  /** A file belongs to one base, and only people who can open that base, and see where the file is in it, get it. */
  readFile(actor: Actor, base: string, id: string) {
    const now = this.open(actor, base)
    if (isRefusal(now)) return now
    const kept = this.#files.find(base, id)
    if (kept === undefined || !this.#seesFile(actor, base, now, id))
      return refuse('not_there', 'There is no such file in this base')
    return { ...kept, content: () => this.#files.content(kept) }
  }

  #seesFile(actor: Actor, base: string, { base: seen, limited }: OpenBase, id: string): boolean {
    return !limited || hasFile(seen, id) || this.#files.isNewOf(base, id, actor.person.id)
  }

  /**
   * All of a base, also what not everybody may see. Only for forms, workflows and storage, which act for nobody.
   * What answers somebody uses open.
   */
  whole(base: string): Held {
    const held = this.#held(base),
      people = Object.fromEntries(this.people(base).map((person) => [person.id, person]))
    // The same base as long as nothing changes, because what is worked out from it is kept by base.
    return JSON.stringify(held.base.people) === JSON.stringify(people)
      ? held
      : this.#keep(base, { ...held, base: { ...held.base, people } })
  }
  #held(base: string): Held {
    const known = this.#open.get(base)
    if (known !== undefined) return this.#keep(base, known)
    const row = this.#store.one('SELECT snapshot, snapshot_at FROM bases WHERE id = ?', base)
    if (!(row?.['snapshot'] instanceof Uint8Array)) throw new Error('This base has no snapshot')
    let now: Base = baseShape.parse(JSON.parse(new TextDecoder().decode(row['snapshot']))),
      revision = Number(row['snapshot_at'])
    for (const change of this.#changesAfter(base, revision)) {
      const next = apply(now, change.puts)
      if (isRefusal(next)) throw new Error(`Change ${change.id} does not fit its base`)
      now = next
      revision = change.revision
    }
    return this.#keep(base, { base: now, revision })
  }
  /** Keeps the ones used last. */
  #keep(base: string, held: Held): Held {
    this.#open.delete(base)
    this.#open.set(base, held)
    for (const [oldest] of this.#open) {
      if (this.#open.size <= openAtOnce) break
      this.#close(oldest)
    }
    return held
  }
  #close(base: string): void {
    this.#open.delete(base)
    for (const key of this.#sights.keys()) if (key.startsWith(`${base} `)) this.#sights.delete(key)
  }
  /** A base that is not deleted, for forms, which need no account. */
  wholeOpen(base: string): Held | undefined {
    return this.#store.one('SELECT 1 FROM bases WHERE id = ? AND deleted IS NULL', base) === undefined
      ? undefined
      : this.whole(base)
  }
  /** What somebody's page has to hear when it has the base at this revision. */
  missed(actor: Actor, base: string, revision: number): readonly LiveEvent[] {
    const now = this.open(actor, base)
    if (isRefusal(now) || now.revision <= revision) return []
    const missed = this.#changesAfter(base, revision),
      { base: whole } = this.whole(base)
    // What the changes in between looked like to them is not known any more.
    const isUnsure =
      now.limited ||
      this.#hiddenUntil(base, now.role) > revision ||
      missed.some(({ puts }) => isAboutOthersViews(puts, actor.person.id, whole))
    return isUnsure ? [{ kind: 'anew', revision: now.revision }] : missed.map((change) => ({ kind: 'changed', change }))
  }
  #changesAfter(base: string, revision: number): readonly Change[] {
    return this.#store
      .all('SELECT content FROM changes WHERE base = ? AND revision > ? ORDER BY revision', base, revision)
      .map(changeIn)
  }
  history(actor: Actor, base: string, before = Number.MAX_SAFE_INTEGER, limit = 50) {
    const now = this.openAll(actor, base, 'viewer', 'you cannot read its history. The history of a record is there')
    if (isRefusal(now)) return now
    return this.#store
      .all(
        'SELECT content FROM changes WHERE base = ? AND revision < ? AND revision > ? ORDER BY revision DESC LIMIT ?',
        base,
        before,
        this.#hiddenUntil(base, now.role),
        limit,
      )
      .map((row) => {
        const { puts, session: _session, changeId: _changeId, ...said } = changeIn(row)
        const isPersonal =
          puts.every(({ at }) => /^tables\/[^/]+\/views\//.test(at)) &&
          isAboutOthersViews(puts, actor.person.id, now.base, this.whole(base).base)
        return isPersonal ? { ...said, says: 'Changed a personal view' } : said
      })
  }

  /** Named edits, from a page or an agent. They are refused where they meet a change that the author had not seen. */
  edit(
    actor: Actor,
    base: string,
    sent: { changeId: string; says: string; session: string; edits: readonly RawEdit[]; baseRevision: number },
  ): Change | Refusal {
    return this.#as(actor, base, sent, (whole, now) => {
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
      if (isRefusal(asked)) return asked
      const done = asked.whole ?? asked.seen,
        // Whoever names a file that they cannot see gets the same answer as for one that is not there.
        file = limited
          ? filesNamed(asked.seen.puts.map(({ after }) => after)).find(
              ({ id }) => !this.#seesFile(actor, base, now, id),
            )
          : undefined
      if (file !== undefined) return notAdded(file.name)
      const nobody = this.#strangers(base, now.base, asked.seen)
      if (nobody !== undefined) return refuse('not_there', `There is no ${nobody} in this base to mention`)
      const met = this.#changesAfter(base, sent.baseRevision).find(
        (change) => change.session !== sent.session && meet(done.puts, change.puts),
      )
      return met === undefined
        ? done
        : refuse(
            'changed_since',
            `${limited ? 'Somebody' : met.byName} changed this in the meantime. Look at it again first`,
          )
    })
  }
  undo(actor: Actor, base: string, sent: { changeId: string; session: string; undoes: string }): Change | Refusal {
    return this.#as(actor, base, { ...sent, says: 'Undo' }, (whole, { base: seen, role: may, limited }) => {
      if (!atLeast(may, 'commenter')) return refuse('not_allowed', 'You can only look at this base')
      const row = this.#store.one('SELECT content FROM changes WHERE base = ? AND id = ?', base, sent.undoes),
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
  #strangers(base: string, before: Base, { base: after, puts }: Done): string | undefined {
    const comments = new Set(puts.flatMap(({ at }) => (at.startsWith('comments/') ? [at.split('/')[1] ?? ''] : [])))
    return [...comments]
      .flatMap((id) => {
        const old = mentionsIn(before.comments[id]?.text ?? '')
        return mentionsIn(after.comments[id]?.text ?? '').filter((person) => !old.includes(person))
      })
      .find((person) => this.roleOf(base, person) === undefined)
  }
  /** What changed in one record, newest first. `next` is for the changes before these. */
  recordHistory(
    actor: Actor,
    base: string,
    { table: name, record, before, limit = 50 }: RecordAsked,
  ): { readonly changes: readonly RecordChange[]; readonly next?: number } | Refusal {
    const open = this.open(actor, base)
    if (isRefusal(open)) return open
    const { base: now, revision, role, limited } = open,
      table = find('table', now.tables, name)
    if (isRefusal(table)) return table
    const until = this.#hiddenUntil(base, role)
    if ((limited || until > 0) && table.records[record] === undefined)
      return refuse('not_there', `There is no record ${record} in ${table.name}`)
    const found = this.#trail.changesOf(base, revision, table.id, record, before, limit),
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
  trash(actor: Actor, base: string, after = 0, limit = 100) {
    const open = this.openAll(actor, base, 'viewer', 'you cannot look into its trash. Ask an owner')
    if (isRefusal(open)) return open
    const { base: now } = open,
      read = this.#trail.reader(base),
      all = this.#gone(actor, base, open, read).filter(({ place }) => isGone(now, place))
    const items = all.slice(after, after + limit).map(({ place, revision, at }) => {
      const { byName, puts } = read(revision),
        home = place.split('/').slice(0, 2).join('/'),
        table = all.find((one) => one.place === home && one.place !== place)
      const of =
        table === undefined
          ? undefined
          : ((wasAt(read(table.revision).puts, home) as unknown as Table | null) ?? undefined)
      return { item: place, ...trashName(now, { place, puts }, of), byName, at }
    })
    return { items, count: all.length, ...(after + limit < all.length ? { next: after + limit } : {}) }
  }
  /** What was deleted since everything was open to this person, without the personal views of others. */
  #gone(actor: Actor, base: string, { revision, role }: OpenBase, read: ReturnType<Trail['reader']>) {
    const until = this.#hiddenUntil(base, role)
    return this.#trail
      .gone(base, revision)
      .filter(
        (one) =>
          one.revision > until &&
          (!one.place.includes('/views/') || !isTheirs(wasAt(read(one.revision).puts, one.place), actor.person.id)),
      )
  }
  /** Puts things from the trash back, as one new change that can be undone. It sets off no workflows. */
  bringBackFromTrash(
    actor: Actor,
    base: string,
    { items, changeId, session }: { items: readonly string[]; changeId: string; session: string },
  ): { readonly change: Change; readonly missing: readonly string[] } | Refusal {
    let missing: readonly string[] = []
    const change = this.#as(
      actor,
      base,
      { changeId, session, says: 'Bring back from the trash', undoes: 'trash' },
      (now, open) => {
        if (!atLeast(open.role, 'editor')) return refuse('not_allowed', 'Only editors can bring things back')
        if (open.limited) return notAll('you cannot bring things back. Ask an owner')
        const wanted = new Set(items),
          read = this.#trail.reader(base)
        const found = this.#gone(actor, base, open, read).filter(({ place }) => wanted.has(place))
        if (found.length < wanted.size)
          return refuse('not_there', 'That is not in the trash. It keeps things for 30 days')
        const done = broughtBack(
          now,
          found.map(({ place, revision }) => ({ place, puts: read(revision).puts })),
        )
        if (!isRefusal(done)) missing = done.missing
        return done
      },
    )
    return isRefusal(change) ? change : { change, missing }
  }
  /** Puts the base back as it was, as one new change that can be undone. */
  restore(actor: Actor, base: string, revision: number, changeId: string): Change | Refusal {
    const sent = { changeId, session: 'restore', says: `Restore version ${revision}`, undoes: `revision ${revision}` }
    return this.#as(actor, base, sent, (now, { role: may, limited }) => {
      if (!atLeast(may, 'editor')) return refuse('not_allowed', 'Only editors can restore an earlier version')
      if (limited || revision < this.#hiddenUntil(base, may))
        return notAll('you cannot restore this version. Ask an owner')
      const puts: Put[] = []
      let back = now
      for (const change of [...this.#changesAfter(base, revision)].reverse()) {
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

  #as(
    actor: Actor,
    base: string,
    said: Said & { readonly session: string },
    /** Gets all of the base, and the base as the person sees it. Gives the steps for all of it. */
    make: (whole: Base, now: OpenBase) => Done | Refusal,
  ): Change | Refusal {
    const may = this.access(actor, base, 'commenter')
    if (isRefusal(may)) return may
    const { id } = actor.person,
      author = { by: id, byName: actor.shownAs, via: actor.via, session: said.session }
    const saved = this.#save(author, base, said, ({ base: whole }) => {
      const now = this.open(actor, base)
      return isRefusal(now) ? now : make(whole, now)
    })
    if (isRefusal(saved)) return saved
    const { change } = saved
    if (saved.after !== undefined) return this.#seenBy(this.#sight(base, id, may), saved)
    // It was made before, and is asked for again.
    let after = this.whole(base).base
    for (const later of [...this.#changesAfter(base, change.revision)].reverse()) after = before(after, later)
    return this.#seenBy(new Sight(id, may), { change, before: before(after, change), after })
  }
  #seenBy(sight: Sight, { change, before, after }: Saved): Change {
    const both = (whole: Base): Both => ({ whole, seen: sight.of(whole) })
    return seenChange(change, both(before), both(after), sight)
  }
  /** What a page of this person is told about a change. */
  #news(base: string, person: string, saved: Saved): LiveEvent {
    const role = this.roleOf(base, person)
    if (role === undefined) return { kind: 'closed', why: 'no_access' }
    const { change, before, after } = saved,
      [was, is] = [isLimited(before, role), isLimited(after, role)]
    // With other rules it is another base for them.
    if (was !== is || ((was || is) && change.puts.some(({ at }) => at.endsWith('/access'))))
      return { kind: 'anew', revision: change.revision }
    return { kind: 'changed', change: this.#seenBy(this.#sight(base, person, role), saved) }
  }
  /** Saves one change and tells everybody. The same changeId from the same author happens once. */
  write(author: Author, base: string, said: Said, make: (held: Held) => Done | Refusal): Change | Refusal {
    const saved = this.#save(author, base, said, make)
    return isRefusal(saved) ? saved : saved.change
  }
  #save(
    author: Author,
    base: string,
    { changeId, says, undoes }: Said,
    make: (held: Held) => Done | Refusal,
  ): Saved | { readonly change: Change; readonly after?: undefined } | Refusal {
    const done = this.#store.together(() => {
      const earlier = this.#store.one(
        'SELECT content FROM changes WHERE base = ? AND by = ? AND change_id = ?',
        base,
        author.by,
        changeId,
      )
      if (earlier !== undefined) return { change: changeIn(earlier) }
      const held = this.whole(base),
        made = make(held)
      if (isRefusal(made)) return made
      const count = Object.values(made.base.tables).reduce((sum, table) => sum + Object.keys(table.records).length, 0)
      if (count > mostRecords) return refuse('too_large', `A base holds at most ${mostRecords} records`)
      const wrong = this.#files.allow(base, made.puts)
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
      this.#store.run(
        'INSERT INTO changes VALUES (?, ?, ?, ?, ?, ?)',
        base,
        revision,
        id,
        changeId,
        author.by,
        JSON.stringify(change),
      )
      this.#store.run('UPDATE bases SET revision = ?, updated = ? WHERE id = ?', revision, at, base)
      if (revision % snapshotEvery === 0)
        this.#store.run(
          'UPDATE bases SET snapshot = ?, snapshot_at = ? WHERE id = ?',
          bytesOf(made.base),
          revision,
          base,
        )
      return { change, before: held.base, after: made.base }
    })
    if (isRefusal(done)) return done
    if (done.after !== undefined) {
      this.#keep(base, { base: done.after, revision: done.change.revision })
      const told = new Map<string, LiveEvent>()
      this.#tell(base, (person) => {
        const event = told.get(person) ?? this.#news(base, person, done)
        told.set(person, event)
        return event
      })
      for (const watcher of this.#watchers) watcher(base, done.change, done.before, done.after)
    }
    return done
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
const changeIn = (row: Readonly<Record<string, unknown>>): Change => readChange(JSON.parse(String(row['content'])))
