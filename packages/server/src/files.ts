import { createHash } from 'node:crypto'
import {
  aboutContent,
  type Base,
  cleanName,
  filesNamed,
  type HeldFile,
  heldFile,
  isPicture,
  type Json,
  type Put,
  packFile,
  type Refusal,
  refuse,
  sizeText,
} from '@agent-tables/engine'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

/** In bytes. */
export interface FileLimits {
  readonly file: number
  readonly base: number
}
export const usualLimits: FileLimits = { file: 25_000_000, base: 1_000_000_000 }
/** How long a file may wait to be put in a record or a comment. After that nobody can have it any more. */
const waits = 24 * 60 * 60 * 1000

interface Kept {
  readonly file: HeldFile
  /** The print of the content. Files with the same content share it. */
  readonly hash: string
}
const keptIn = (row: Readonly<Record<string, unknown>>): Kept => ({
  file: heldFile.parse(JSON.parse(String(row['about']))),
  hash: String(row['hash']),
})

export const notAdded = (name: string) => refuse('invalid', `${name} was not added to this base. Add the file first`)
const inRecords = new WeakMap<object, ReadonlySet<string>>()
/** Whether a base, or what somebody sees of it, has a file in a record or a comment. */
export function hasFile(base: Base, id: string): boolean {
  const idsIn = (items: object, tree: () => Json) => {
    let ids = inRecords.get(items)
    if (ids === undefined) {
      ids = new Set(filesNamed(tree()).map((file) => file.id))
      inRecords.set(items, ids)
    }
    return ids
  }
  if (idsIn(base.comments, () => base.comments as unknown as Json).has(id)) return true
  return Object.values(base.tables).some((table) => {
    const { fields, records } = table,
      files = Object.values(fields).filter(({ kind }) => kind === 'files')
    if (files.length === 0) return false
    const cells = () => Object.values(records).flatMap(({ values }) => files.map((field) => values[field.id] ?? null))
    return idsIn(table, () => cells() as Json).has(id)
  })
}

/**
 * The content of files. A base only names them. Callers have checked access to the base.
 *
 * A file that was ever in a record or a comment stays, because undo, restore and history can bring it back. One
 * that never got into any goes after a day.
 */
export class Files {
  readonly #store: Store
  readonly limits: FileLimits
  constructor(store: Store, limits: FileLimits = usualLimits) {
    this.#store = store
    this.limits = limits
  }

  /** What a file will be called and is, going by its content. */
  about(givenName: string, content: Uint8Array): Omit<HeldFile, 'id' | 'size'> {
    const name = cleanName(givenName)
    return { name, ...aboutContent(content, name) }
  }
  add(base: string, person: string, givenName: string, content: Uint8Array): HeldFile | Refusal {
    const about = this.about(givenName, content),
      { name } = about,
      { file: most, base: mostInBase } = this.limits
    if (content.length === 0) return refuse('invalid', `${name} is empty`)
    if (content.length > most) return refuse('too_large', `${name} is larger than ${sizeText(most)}`)
    const file: HeldFile = { id: newId('x_'), size: content.length, ...about },
      hash = createHash('sha256').update(content).digest('hex')
    return this.#store.together(() => {
      this.forgetUnused(base)
      const held = Number(this.#store.one('SELECT sum(size) AS held FROM files WHERE base = ?', base)?.['held'] ?? 0)
      if (held + file.size > mostInBase)
        return refuse(
          'too_large',
          `The files of a base take at most ${sizeText(mostInBase)}, with those that its history keeps. There is no room for ${name}`,
        )
      this.#store.run('INSERT OR IGNORE INTO contents VALUES (?, ?)', hash, content)
      this.#store.run(
        'INSERT INTO files (base, id, about, size, hash, added, used, person) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
        base,
        file.id,
        packFile(file),
        file.size,
        hash,
        new Date().toISOString(),
        person,
      )
      return file
    })
  }
  /** Deletes the files that waited too long, of one base or of all. */
  forgetUnused(only?: string): void {
    const before = new Date(Date.now() - waits).toISOString()
    this.#store.together(() => {
      for (const { base, id, hash } of this.#store.all(
        'SELECT base, id, hash FROM files WHERE base = coalesce(?, base) AND used = 0 AND added < ?',
        only ?? null,
        before,
      )) {
        this.#store.run('DELETE FROM files WHERE base = ? AND id = ?', String(base), String(id))
        this.#store.run(
          'DELETE FROM contents WHERE hash = ? AND NOT EXISTS (SELECT 1 FROM files WHERE files.hash = contents.hash)',
          String(hash),
        )
      }
    })
  }

  find(base: string, id: string): Kept | undefined {
    const row = this.#store.one('SELECT about, hash FROM files WHERE base = ? AND id = ?', base, id)
    return row === undefined ? undefined : keptIn(row)
  }
  /** Whether this person just added it, and no record has it yet. */
  isNewOf(base: string, id: string, person: string): boolean {
    return (
      this.#store.one('SELECT 1 FROM files WHERE base = ? AND id = ? AND used = 0 AND person = ?', base, id, person) !==
      undefined
    )
  }
  content({ hash }: Kept): Uint8Array<ArrayBuffer> {
    const content = this.#store.one('SELECT content FROM contents WHERE hash = ?', hash)?.['content']
    if (!(content instanceof Uint8Array)) throw new Error('This file has no content')
    return content as Uint8Array<ArrayBuffer>
  }

  /** Refuses a change that names a file which was not added to this base, or that lies about one. */
  allow(base: string, puts: readonly Put[]): Refusal | undefined {
    const seen = new Map<string, string>()
    for (const named of filesNamed(puts.map(({ after }) => after))) {
      // Only the name is for people to change.
      const said = packFile({ ...named, name: '' })
      if (seen.get(named.id) === said) continue
      seen.set(named.id, said)
      const kept = this.find(base, named.id)
      if (kept === undefined) return notAdded(named.name)
      if (packFile({ ...kept.file, name: '' }) !== said)
        return refuse('invalid', `Only the name of ${named.name} can be changed. Write the rest as it was read`)
    }
    for (const id of seen.keys()) this.#store.run('UPDATE files SET used = 1 WHERE base = ? AND id = ?', base, id)
    return undefined
  }
  /** Whether the files of these records, which are in another base, still fit into this one. */
  hasRoom(to: string, tree: Json): boolean {
    const more = new Map(filesNamed(tree).map(({ id, size }) => [id, size]))
    if (more.size === 0) return true
    for (const id of more.keys()) if (this.find(to, id) !== undefined) more.delete(id)
    const held = Number(this.#store.one('SELECT sum(size) AS held FROM files WHERE base = ?', to)?.['held'] ?? 0)
    return more.values().reduce((sum, size) => sum + size, held) <= this.limits.base
  }
  /** Lets another base have the files that these records name. Those of comments stay behind with them. They share the content. */
  share(from: string, to: string, tree: Base): void {
    for (const id of new Set(filesNamed(tree as unknown as Json).map((file) => file.id)))
      this.#store.run(
        'INSERT OR IGNORE INTO files (base, id, about, size, hash, added, used) SELECT ?, id, about, size, hash, added, 1 FROM files WHERE base = ? AND id = ?',
        to,
        from,
        id,
      )
  }
}

const encoded = (name: string): string =>
  encodeURIComponent(name).replaceAll(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
/**
 * What goes with a file, so that nothing in it can run as a page of this site. Only the pictures that a
 * browser shows without running anything are shown. Everything else is a download without a kind.
 */
export function headersFor(file: HeldFile, name: string, download: boolean): Record<string, string> {
  const shows = isPicture(file),
    clean = cleanName(name),
    plain = clean.replaceAll(/[^\x20-\x7E]|["\\%]/g, '_')
  return {
    'Content-Type': shows ? file.type : 'application/octet-stream',
    'Content-Disposition': `${shows && !download ? 'inline' : 'attachment'}; filename="${plain}"; filename*=UTF-8''${encoded(clean)}`,
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    // A browser may keep it, but asks each time whether the person may still see it.
    'Cache-Control': 'private, no-cache',
  }
}
