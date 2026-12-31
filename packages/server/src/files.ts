import { createHash } from 'node:crypto'
import { type Bucket, type Files as Contents, openFiles, type Sql, type Transaction } from '@agent-kit/database'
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
import { stored } from '@agent-tables/engine/schema'
import { newId } from './rules/tokens.ts'
import type { Database } from './store.ts'
import type { Turns } from './turns.ts'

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
const aboutIn = stored(heldFile)
const keptIn = (row: Readonly<Record<string, unknown>>): Kept => ({
  file: aboutIn(JSON.parse(String(row.about))),
  hash: String(row.hash),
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
  readonly #db: Database
  readonly #turns: Turns
  /** In the database or in a bucket, by the print of the content. */
  readonly #contents: Contents
  readonly limits: FileLimits
  constructor(db: Database, turns: Turns, bucket?: Bucket, limits: FileLimits = usualLimits) {
    this.#db = db
    this.#turns = turns
    this.#contents = openFiles(db, bucket)
    this.limits = limits
  }

  /** What a file will be called and is, going by its content. */
  about(givenName: string, content: Uint8Array): Omit<HeldFile, 'id' | 'size'> {
    const name = cleanName(givenName)
    return { name, ...aboutContent(content, name) }
  }
  /** `also` is part of the same transaction. It may refuse before anything is kept, and note more about the file. */
  async add(
    base: string,
    person: string,
    givenName: string,
    content: Uint8Array,
    also?: {
      readonly refuses: (sql: Sql) => Promise<Refusal | undefined>
      readonly note: (sql: Sql, id: string) => Promise<unknown>
    },
  ): Promise<HeldFile | Refusal> {
    const about = this.about(givenName, content),
      { name } = about
    if (content.length === 0) return refuse('invalid', `${name} is empty`)
    if (content.length > this.limits.file)
      return refuse('too_large', `${name} is larger than ${sizeText(this.limits.file)}`)
    const file: HeldFile = { id: newId('x_'), size: content.length, ...about },
      hash = createHash('sha256').update(content).digest('hex')
    const refuses = async (sql: Sql) => (await also?.refuses(sql)) ?? (await this.#isFull(sql, base, file))
    for (;;) {
      // Sending the content can take a while, so that happens first, and not for a file that will be refused.
      const no = await refuses(this.#db)
      if (no !== undefined) return no
      const upload = (await this.#has(this.#db, hash)) ? undefined : await this.#contents.upload(content)
      const added = await this.#turns.save(base, async (sql) => {
        await this.#forgetUnused(sql, base, hash)
        const no = await refuses(sql)
        if (no !== undefined) return no
        if (!(await this.#has(sql, hash))) {
          // It was there a moment ago, and the last base that had it let it go.
          if (upload === undefined) return undefined
          await upload.save(sql, hash)
        }
        await sql.run(
          `INSERT INTO base_files (base, id, about, size, hash, added, used, person)
           VALUES ($1, $2, $3, $4, $5, $6, false, $7)`,
          [base, file.id, packFile(file), file.size, hash, new Date().toISOString(), person],
        )
        await also?.note(sql, file.id)
        return file
      })
      if (added !== undefined) return added
    }
  }
  async #has(sql: Sql, hash: string): Promise<boolean> {
    return (await sql.one('SELECT 1 FROM files WHERE key = $1', [hash])) !== undefined
  }
  async #held(sql: Sql, base: string): Promise<number> {
    const before = new Date(Date.now() - waits).toISOString()
    const row = await sql.one('SELECT sum(size) AS held FROM base_files WHERE base = $1 AND (used OR added >= $2)', [
      base,
      before,
    ])
    return Number(row?.held ?? 0)
  }
  async #isFull(sql: Sql, base: string, { name, size }: HeldFile): Promise<Refusal | undefined> {
    const most = this.limits.base
    return (await this.#held(sql, base)) + size > most
      ? refuse(
          'too_large',
          `The files of a base take at most ${sizeText(most)}, with those that its history keeps. There is no room for ${name}`,
        )
      : undefined
  }
  /** Deletes the files that waited too long, of all bases, and what is left of uploads that failed. */
  async tidy(): Promise<void> {
    const before = new Date(Date.now() - waits).toISOString()
    for (const { base } of await this.#db.all('SELECT DISTINCT base FROM base_files WHERE NOT used AND added < $1', [
      before,
    ]))
      await this.#turns.save(String(base), (sql) => this.#forgetUnused(sql, String(base)))
    await this.#contents.sweep()
  }
  /** Also locks `wanted`, the content that is to be added, so that nobody deletes or adds it at the same time. */
  async #forgetUnused(sql: Transaction, base: string, wanted?: string): Promise<void> {
    const before = new Date(Date.now() - waits).toISOString()
    const gone = await sql.all('DELETE FROM base_files WHERE base = $1 AND NOT used AND added < $2 RETURNING hash', [
      base,
      before,
    ])
    const hashes = new Set([...gone.map(({ hash }) => String(hash)), ...(wanted === undefined ? [] : [wanted])])
    // In the same order everywhere, so that two bases never wait for each other.
    for (const hash of [...hashes].sort()) {
      await sql.lock(`content:${hash}`)
      if (hash !== wanted && (await sql.one('SELECT 1 FROM base_files WHERE hash = $1 LIMIT 1', [hash])) === undefined)
        await this.#contents.remove(sql, hash)
    }
  }

  async find(base: string, id: string): Promise<Kept | undefined> {
    const row = await this.#db.one('SELECT about, hash FROM base_files WHERE base = $1 AND id = $2', [base, id])
    return row === undefined ? undefined : keptIn(row)
  }
  /** Whether this person just added it, and no record has it yet. */
  async isNewOf(base: string, id: string, person: string, sql: Sql = this.#db): Promise<boolean> {
    const row = await sql.one('SELECT 1 FROM base_files WHERE base = $1 AND id = $2 AND NOT used AND person = $3', [
      ...[base, id, person],
    ])
    return row !== undefined
  }
  async content({ hash }: Kept): Promise<Uint8Array<ArrayBuffer>> {
    const content = await this.#contents.read(this.#db, hash)
    if (content === undefined) throw new Error('This file has no content')
    return content as Uint8Array<ArrayBuffer>
  }

  /** Refuses a change that names a file which was not added to this base, or that lies about one. */
  async allow(sql: Sql, base: string, puts: readonly Put[]): Promise<Refusal | undefined> {
    const named = filesNamed(puts.map(({ after }) => after))
    if (named.length === 0) return undefined
    const ids = [...new Set(named.map(({ id }) => id))]
    const rows = await sql.all('SELECT id, about, hash FROM base_files WHERE base = $1 AND id = ANY($2)', [base, ids]),
      kept = new Map(rows.map((row) => [String(row.id), keptIn(row)]))
    // Only the name is for people to change.
    const said = (file: HeldFile) => packFile({ ...file, name: '' })
    for (const file of named) {
      const own = kept.get(file.id)
      if (own === undefined) return notAdded(file.name)
      if (said(own.file) !== said(file))
        return refuse('invalid', `Only the name of ${file.name} can be changed. Write the rest as it was read`)
    }
    await sql.run('UPDATE base_files SET used = true WHERE base = $1 AND id = ANY($2) AND NOT used', [base, ids])
    return undefined
  }
  /** Whether the files of these records, which are in another base, still fit into this one. */
  async hasRoom(sql: Sql, to: string, tree: Json): Promise<boolean> {
    const more = new Map(filesNamed(tree).map(({ id, size }) => [id, size]))
    if (more.size === 0) return true
    for (const { id } of await sql.all('SELECT id FROM base_files WHERE base = $1 AND id = ANY($2)', [
      ...[to, [...more.keys()]],
    ]))
      more.delete(String(id))
    return more.values().reduce((sum, size) => sum + size, await this.#held(sql, to)) <= this.limits.base
  }
  /** Lets another base have the files that these records name. Those of comments stay behind with them. They share the content. */
  async share(sql: Sql, from: string, to: string, tree: Json): Promise<void> {
    await sql.run(
      `INSERT INTO base_files (base, id, about, size, hash, added, used)
       SELECT $1, id, about, size, hash, added, true FROM base_files WHERE base = $2 AND id = ANY($3)
       ON CONFLICT DO NOTHING`,
      [to, from, [...new Set(filesNamed(tree).map(({ id }) => id))]],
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
