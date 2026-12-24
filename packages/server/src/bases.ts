import {
  apply,
  atLeast,
  type Base,
  base as baseShape,
  type Change,
  type Done,
  emptyBase,
  idsFrom,
  isRefusal,
  type LiveEvent,
  meet,
  type Put,
  type RawEdit,
  type Refusal,
  type Role,
  readChange,
  refuse,
  request,
  roles,
  undoOf,
} from '@agent-tables/engine'
import { z } from 'zod'
import type { Actor } from './people.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

interface Held {
  readonly base: Base
  readonly revision: number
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
type Listener = (base: string, event: LiveEvent, only?: string) => void
/** Told after a change is saved, with the base before and after it. */
type Watcher = (base: string, change: Change, before: Base, after: Base) => void

/** Changes between two saved snapshots. Opening a base plays at most this many again. */
const snapshotEvery = 50
const openAtOnce = 50
const mostRecords = 100_000
const role = z.enum(roles)
const notThere = () => refuse('not_there', 'There is no such base, or you have no access to it')
const bytesOf = (base: Base): Uint8Array => new TextEncoder().encode(JSON.stringify(base))

export class Bases {
  readonly #store: Store
  readonly #open = new Map<string, Held>()
  readonly #listeners = new Set<Listener>()
  #watcher: Watcher | undefined
  constructor(store: Store) {
    this.#store = store
  }
  readonly listen = (listener: Listener): void => {
    this.#listeners.add(listener)
  }
  readonly watch = (watcher: Watcher): void => {
    this.#watcher = watcher
  }
  #tell(base: string, event: LiveEvent, only?: string): void {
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
  /** What the actor may do here, or why they may not. */
  access(actor: Actor, base: string, needs: Role = 'viewer'): Role | Refusal {
    const has = this.roleOf(base, actor.person.id)
    if (has === undefined) return notThere()
    if (!atLeast(has, needs)) return refuse('not_allowed', `You are ${has} of this base, and this needs ${needs}`)
    if (needs !== 'viewer' && !actor.mayEdit) return refuse('not_allowed', 'This key is for reading only')
    return has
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
  /** A copy starts quiet: its forms are closed, its workflows are off and nobody has commented. */
  duplicate(actor: Actor, base: string, title: string): string | Refusal {
    const may = this.access(actor, base)
    if (isRefusal(may)) return may
    const from = this.read(base).base
    return this.create(actor, title, {
      ...from,
      comments: {},
      forms: Object.fromEntries(Object.entries(from.forms).map(([id, form]) => [id, { ...form, open: false }])),
      workflows: Object.fromEntries(Object.entries(from.workflows).map(([id, one]) => [id, { ...one, on: false }])),
    })
  }
  rename(actor: Actor, base: string, title: string): Refusal | undefined {
    const may = this.access(actor, base, 'editor')
    if (isRefusal(may)) return may
    this.#store.run('UPDATE bases SET title = ? WHERE id = ?', title, base)
    for (const member of this.members(base)) this.#tell(base, { kind: 'base', title, role: member.role }, member.id)
    return undefined
  }
  delete(actor: Actor, base: string): Refusal | undefined {
    const may = this.access(actor, base, 'owner')
    if (isRefusal(may)) return may
    this.#store.run('UPDATE bases SET deleted = ? WHERE id = ?', new Date().toISOString(), base)
    this.#open.delete(base)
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
  /** Gives, changes or takes away somebody's access. A base always keeps an owner. */
  setMember(actor: Actor, base: string, person: string, next: Role | undefined): Refusal | undefined {
    return this.#store.together(() => {
      const leaving = next === undefined && person === actor.person.id
      const may = this.access(actor, base, leaving ? 'viewer' : 'owner')
      if (isRefusal(may)) return may
      const owners = this.members(base).filter((member) => member.role === 'owner')
      if (next !== 'owner' && owners.length === 1 && owners[0]?.id === person)
        return refuse('invalid', 'Make somebody else an owner first')
      if (next === undefined) this.#store.run('DELETE FROM members WHERE base = ? AND person = ?', base, person)
      else this.#store.run('INSERT OR REPLACE INTO members VALUES (?, ?, ?)', base, person, next)
      const title = this.title(base)
      this.#tell(
        base,
        next === undefined ? { kind: 'closed', why: 'no_access' } : { kind: 'base', title, role: next },
        person,
      )
      return undefined
    })
  }
  title(base: string): string {
    return String(this.#store.one('SELECT title FROM bases WHERE id = ?', base)?.['title'])
  }

  /** Callers have checked access. */
  read(base: string): Held {
    const known = this.#open.get(base)
    if (known !== undefined) return this.#keep(base, known)
    const row = this.#store.one('SELECT snapshot, snapshot_at FROM bases WHERE id = ?', base)
    if (!(row?.['snapshot'] instanceof Uint8Array)) throw new Error('This base has no snapshot')
    let now: Base = baseShape.parse(JSON.parse(new TextDecoder().decode(row['snapshot']))),
      revision = Number(row['snapshot_at'])
    for (const change of this.changesAfter(base, revision)) {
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
      this.#open.delete(oldest)
    }
    return held
  }
  /** A base that is not deleted, for forms, which need no account. */
  readOpen(base: string): Held | undefined {
    return this.#store.one('SELECT 1 FROM bases WHERE id = ? AND deleted IS NULL', base) === undefined
      ? undefined
      : this.read(base)
  }
  changesAfter(base: string, revision: number): readonly Change[] {
    return this.#store
      .all('SELECT content FROM changes WHERE base = ? AND revision > ? ORDER BY revision', base, revision)
      .map(changeIn)
  }
  history(base: string, before = Number.MAX_SAFE_INTEGER, limit = 50) {
    return this.#store
      .all(
        'SELECT content FROM changes WHERE base = ? AND revision < ? ORDER BY revision DESC LIMIT ?',
        base,
        before,
        limit,
      )
      .map((row) => {
        const { puts: _puts, session: _session, changeId: _changeId, ...said } = changeIn(row)
        return said
      })
  }

  /** Named edits, from a page or an agent. They are refused where they meet a change that the author had not seen. */
  edit(
    actor: Actor,
    base: string,
    sent: { changeId: string; says: string; session: string; edits: readonly RawEdit[]; baseRevision: number },
  ): Change | Refusal {
    return this.#as(actor, base, sent, ({ base: now }, may) => {
      const context = {
        id: idsFrom(sent.changeId),
        by: actor.person.id,
        byName: actor.shownAs,
        isOwner: may === 'owner',
        now: new Date().toISOString(),
      }
      const done = request(now, sent.edits, context, may)
      if (isRefusal(done)) return done
      const met = this.changesAfter(base, sent.baseRevision).find(
        (change) => change.session !== sent.session && meet(done.puts, change.puts),
      )
      return met === undefined
        ? done
        : refuse('changed_since', `${met.byName} changed this in the meantime. Look at it again first`)
    })
  }
  undo(actor: Actor, base: string, sent: { changeId: string; session: string; undoes: string }): Change | Refusal {
    return this.#as(actor, base, { ...sent, says: 'Undo' }, ({ base: now }, may) => {
      if (!atLeast(may, 'commenter')) return refuse('not_allowed', 'You can only look at this base')
      const row = this.#store.one('SELECT content FROM changes WHERE base = ? AND id = ?', base, sent.undoes),
        change = row === undefined ? undefined : changeIn(row)
      if (change === undefined) return refuse('not_there', 'There is no such change')
      if (change.by !== actor.person.id)
        return refuse('not_allowed', `${change.byName} made this change. You can undo your own`)
      // Somebody who may only comment now can still have edits from before.
      if (!atLeast(may, 'editor') && change.puts.some(({ at }) => !at.startsWith('comments/')))
        return refuse('not_allowed', `You are ${may} of this base, and this needs editor`)
      return undoOf(now, change)
    })
  }
  /** Puts the base back as it was, as one new change that can be undone. */
  restore(actor: Actor, base: string, revision: number, changeId: string): Change | Refusal {
    const sent = { changeId, session: 'restore', says: `Restore version ${revision}`, undoes: `revision ${revision}` }
    return this.#as(actor, base, sent, ({ base: now }, may) => {
      if (!atLeast(may, 'editor')) return refuse('not_allowed', 'Only editors can restore an earlier version')
      const puts: Put[] = []
      let back = now
      for (const change of [...this.changesAfter(base, revision)].reverse()) {
        const done = undoOf(back, change)
        if (isRefusal(done)) return done
        puts.push(...done.puts)
        back = done.base
      }
      return puts.length === 0 ? refuse('invalid', 'The base is at this version already') : { base: back, puts }
    })
  }

  #as(
    actor: Actor,
    base: string,
    said: Said & { readonly session: string },
    make: (held: Held, may: Role) => Done | Refusal,
  ): Change | Refusal {
    const may = this.access(actor, base, 'commenter')
    if (isRefusal(may)) return may
    const author = { by: actor.person.id, byName: actor.shownAs, via: actor.via, session: said.session }
    return this.write(author, base, said, (held) => make(held, may))
  }
  /** Saves one change and tells everybody. The same changeId from the same author happens once. */
  write(
    author: Author,
    base: string,
    { changeId, says, undoes }: Said,
    make: (held: Held) => Done | Refusal,
  ): Change | Refusal {
    const done = this.#store.together(() => {
      const earlier = this.#store.one(
        'SELECT content FROM changes WHERE base = ? AND by = ? AND change_id = ?',
        base,
        author.by,
        changeId,
      )
      if (earlier !== undefined) return { change: changeIn(earlier) }
      const held = this.read(base),
        made = make(held)
      if (isRefusal(made)) return made
      const count = Object.values(made.base.tables).reduce((sum, table) => sum + Object.keys(table.records).length, 0)
      if (count > mostRecords) return refuse('too_large', `A base holds at most ${mostRecords} records`)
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
      this.#tell(base, { kind: 'changed', change: done.change })
      this.#watcher?.(base, done.change, done.before, done.after)
    }
    return done.change
  }
}
const changeIn = (row: Readonly<Record<string, unknown>>): Change => readChange(JSON.parse(String(row['content'])))
