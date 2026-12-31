import { Result, Schema, SchemaTransformation } from 'effect'
import { fileId, type Value } from './model.ts'
import { int, strictly, text } from './schema.ts'
import type { Json } from './tree.ts'

export const mostInCell = 100
const longestName = 200

/**
 * A name that is safe to show, to save under and to put in a header: no folders, no line breaks, and none of
 * the signs that turn text around, which make "exe.png" out of "gnp.exe".
 */
export function cleanName(text: string): string {
  const clean = text
    .toWellFormed()
    .normalize('NFC')
    .replaceAll(/[\p{Cc}\p{Zl}\p{Zp}\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '')
    .replaceAll(/[/\\]/g, '-')
    .trim()
  if (clean === '' || /^\.+$/.test(clean)) return 'file'
  if (clean.length <= longestName) return clean
  const ending = /\.\w{1,10}$/.exec(clean)?.[0] ?? ''
  return (clean.slice(0, longestName - ending.length) + ending).toWellFormed()
}

const pixels = int.check(Schema.isGreaterThan(0))
/** A file of a record. The content is kept elsewhere, under this ID. Only the name is for people to change. */
export const heldFile = Schema.Struct({
  id: fileId,
  name: Schema.String.pipe(
    Schema.decodeTo(Schema.String, SchemaTransformation.transform({ decode: cleanName, encode: (name) => name })),
  ),
  type: text(100),
  size: int.check(Schema.isGreaterThanOrEqualTo(0)),
  width: Schema.optional(pixels),
  height: Schema.optional(pixels),
})
export type HeldFile = typeof heldFile.Type
const heldIn = strictly(heldFile)
const readFile = (input: unknown): HeldFile | undefined => Result.getOrUndefined(heldIn(input))

/**
 * A cell keeps each file as one text, so a cell stays a list of texts like any other. The parts are always
 * in the same order, so the same file always gives the same text.
 */
export const packFile = ({ id, name, type, size, width, height }: HeldFile): string =>
  JSON.stringify({ id, name, type, size, width, height })
const start = '{"id":"x_'
function unpacked(text: string): HeldFile | undefined {
  if (!text.startsWith(start)) return undefined
  try {
    return readFile(JSON.parse(text))
  } catch {
    return undefined
  }
}
const known = new WeakMap<object, readonly HeldFile[]>()
/** The files in a cell. */
export function filesIn(value: Value | undefined): readonly HeldFile[] {
  if (!Array.isArray(value)) return []
  let files = known.get(value)
  if (files === undefined) {
    files = (value as readonly string[]).flatMap((one) => unpacked(one) ?? [])
    known.set(value, files)
  }
  return files
}
/** What a person or an agent wrote into a cell, as the cell keeps it. Undefined if it is not a list of files. */
export function packedFiles(input: Json): readonly string[] | undefined {
  if (!Array.isArray(input)) return undefined
  const files = new Map<string, string>()
  for (const one of input as readonly Json[]) {
    const file = typeof one === 'string' ? unpacked(one) : readFile(one)
    if (file === undefined) return undefined
    files.set(file.id, packFile(file))
  }
  return [...files.values()]
}
/** Every file that is named anywhere in this part of a base, or in what a change writes. */
export function filesNamed(tree: Json): readonly HeldFile[] {
  const found: HeldFile[] = []
  const look = (part: Json): void => {
    if (typeof part !== 'object' || part === null) return
    if (!Array.isArray(part)) for (const one of Object.values(part)) look(one)
    else
      for (const one of part as readonly Json[])
        if (typeof one !== 'string') look(one)
        else {
          const file = unpacked(one)
          if (file !== undefined) found.push(file)
        }
  }
  look(tree)
  return found
}

/** The pictures a browser shows without running anything in them. An SVG can hold a script, so it is not one. */
export const pictureTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'] as const
export const isPicture = ({ type }: Pick<HeldFile, 'type'>): boolean =>
  (pictureTypes as readonly string[]).includes(type)

/** What a file that is no picture is called, by the end of its name. Only for showing: it never decides anything. */
const endings: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
}
type About = Pick<HeldFile, 'type' | 'width' | 'height'>
/** What a file is, going by its first bytes. Neither the name nor the sender can make it a picture. */
export function aboutContent(bytes: Uint8Array, name: string): About {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to)),
    short = (at: number, isLittle = false) => (at + 2 <= bytes.length ? view.getUint16(at, isLittle) : 0),
    long = (at: number, isLittle = false) => (at + 4 <= bytes.length ? view.getUint32(at, isLittle) : 0)
  const picture = (type: (typeof pictureTypes)[number], width = 0, height = 0): About =>
    Schema.is(pixels)(width) && Schema.is(pixels)(height) ? { type, width, height } : { type }
  if (text(0, 8) === '\x89PNG\r\n\x1A\n') return picture('image/png', long(16), long(20))
  if (/^GIF8[79]a$/.test(text(0, 6))) return picture('image/gif', short(6, true), short(8, true))
  if (text(0, 3) === '\xFF\xD8\xFF') {
    // The size is in the first part that starts a frame. The parts before it say how long they are.
    for (let at = 2; bytes[at] === 0xff && at + 9 <= bytes.length; at += 2 + short(at + 2)) {
      const mark = bytes[at + 1] ?? 0
      if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc)
        return picture('image/jpeg', short(at + 7), short(at + 5))
    }
    return picture('image/jpeg')
  }
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    const kind = text(12, 16)
    if (kind === 'VP8 ') return picture('image/webp', short(26, true) & 0x3fff, short(28, true) & 0x3fff)
    if (kind === 'VP8L') {
      const bits = long(21, true)
      return picture('image/webp', (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
    }
    return kind === 'VP8X' && bytes.length >= 30
      ? picture('image/webp', (long(23, true) >>> 8) + 1, (long(26, true) >>> 8) + 1)
      : picture('image/webp')
  }
  if (/^ftypavi[fs]$/.test(text(4, 12))) return picture('image/avif')
  return { type: endings[/\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream' }
}

/** A size as people read it. */
export function sizeText(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} KB`
  return `${Number.parseFloat((bytes / 1_000_000).toFixed(1))} MB`
}
