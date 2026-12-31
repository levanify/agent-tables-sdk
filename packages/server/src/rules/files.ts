/** What a file is and how it goes out. A base only names its files. */
import {
  type Base,
  cleanName,
  filesNamed,
  type HeldFile,
  isPicture,
  type Json,
  type Refusal,
  refuse,
} from '@agent-tables/engine'

/** In bytes. */
export interface FileLimits {
  readonly file: number
  readonly base: number
}
export const usualLimits: FileLimits = { file: 25_000_000, base: 1_000_000_000 }

export interface Kept {
  readonly file: HeldFile
  /** The print of the content. Files with the same content share it. */
  readonly hash: string
}
export const notAdded = (name: string): Refusal =>
  refuse('invalid', `${name} was not added to this base. Add the file first`)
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
