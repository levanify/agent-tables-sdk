import { Effect, Schema, Stream } from 'effect'
import { type Refusal, refuse } from './refusal.ts'

const endSign = 0x06054b50,
  listSign = 0x02014b50,
  fileSign = 0x04034b50
const mostFiles = 5_000
const damaged = () => refuse('invalid', 'This file is damaged, or it is not what its name says')

/** Bytes that do not unpack. */
class Damaged extends Schema.TaggedError<Damaged, { readonly brand: unique symbol }>()('Damaged', {}) {}
/** More came out than may. */
class TooMuch extends Schema.TaggedError<TooMuch, { readonly brand: unique symbol }>()('TooMuch', {}) {}
/** A place outside the file, or bytes that do not unpack. Anything else is a mistake of ours. */
const damageIn = (error: unknown): Damaged => {
  if (
    error instanceof RangeError ||
    error instanceof TypeError ||
    (error instanceof Error && 'code' in error && error.code !== undefined)
  )
    return new Damaged()
  throw error
}
const joined = (parts: readonly Uint8Array[], size: number): Uint8Array<ArrayBuffer> => {
  const all = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
const through = Effect.fnUntraced(function* (
  bytes: Uint8Array<ArrayBuffer>,
  way: CompressionStream | DecompressionStream,
  most: number,
): Effect.fn.Return<Uint8Array<ArrayBuffer>, Damaged | TooMuch> {
  const parts: Uint8Array[] = []
  let size = 0
  // Whoever stops reading ends the stream, so a small file that would fill the memory gets no further than this.
  yield* Stream.fromReadableStream({
    evaluate: () => new Blob([bytes]).stream().pipeThrough(way),
    onError: damageIn,
  }).pipe(
    Stream.runForEach((part) => {
      size += part.length
      if (size > most) return Effect.fail(new TooMuch())
      parts.push(part)
      return Effect.void
    }),
  )
  return joined(parts, size)
})

type Unpacked = ReadonlyMap<string, Uint8Array<ArrayBuffer>>
/**
 * Unpacks the files of a zip that `wants` names. `most` is how many bytes may come out of all of them. It is
 * counted while they are unpacked, because what a zip says about its own sizes can be a lie.
 */
export const unzip = (
  bytes: Uint8Array<ArrayBuffer>,
  wants: (name: string) => boolean,
  most: number,
): Effect.Effect<Unpacked | Refusal> =>
  Effect.gen(function* () {
    const files = new Map<string, Uint8Array<ArrayBuffer>>(),
      packed = packedIn(bytes, wants)
    let left = most
    for (;;) {
      const next = yield* Effect.try({ try: () => packed.next(), catch: damageIn })
      if (next.done === true) return next.value ?? files
      const { name, method, content } = next.value
      if (method === 0 && content.length > left) return yield* new TooMuch()
      const file = method === 0 ? content : yield* through(content, new DecompressionStream('deflate-raw'), left)
      left -= file.length
      files.set(name, file)
    }
  }).pipe(
    Effect.catchTags({
      Damaged: () => Effect.succeed(damaged()),
      TooMuch: () => Effect.succeed(refuse('too_large', 'This file is too large once it is unpacked')),
    }),
  )
interface Packed {
  readonly name: string
  readonly method: number
  readonly content: Uint8Array<ArrayBuffer>
}
/** One after the other, so that what comes first in the file is what is said about it. */
function* packedIn(
  bytes: Uint8Array<ArrayBuffer>,
  wants: (name: string) => boolean,
): Generator<Packed, Refusal | undefined, undefined> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  for (const first = Math.max(0, end - 0xffff); end >= first; end--) if (view.getUint32(end, true) === endSign) break
  if (end < 0 || view.getUint32(end, true) !== endSign) return damaged()
  const count = view.getUint16(end + 10, true)
  if (count > mostFiles) return refuse('too_large', 'There are too many parts in this file')
  let at = view.getUint32(end + 16, true)
  for (let index = 0; index < count; index++) {
    if (view.getUint32(at, true) !== listSign) return damaged()
    const flags = view.getUint16(at + 8, true),
      method = view.getUint16(at + 10, true),
      size = view.getUint32(at + 20, true),
      nameSize = view.getUint16(at + 28, true),
      start = view.getUint32(at + 42, true),
      name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameSize))
    at += 46 + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    if (!wants(name)) continue
    if ((flags & 1) !== 0) return refuse('invalid', 'This file is locked with a password')
    if (view.getUint32(start, true) !== fileSign) return damaged()
    const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true)
    if (from + size > bytes.length || (method !== 0 && method !== 8)) return damaged()
    yield { name, method, content: bytes.subarray(from, from + size) }
  }
  return undefined
}

const checks = Uint32Array.from({ length: 256 }, (_, byte) => {
  let check = byte
  for (let bit = 0; bit < 8; bit++) check = (check & 1) === 1 ? 0xedb88320 ^ (check >>> 1) : check >>> 1
  return check >>> 0
})
function checkOf(bytes: Uint8Array): number {
  let check = 0xffffffff
  for (const byte of bytes) check = (checks[(check ^ byte) & 0xff] ?? 0) ^ (check >>> 8)
  return (check ^ 0xffffffff) >>> 0
}
/** Packing takes any bytes, and as many as there are. */
const isOurs = () => Effect.die(new Error('A file could not be packed'))
/** Packs text files. The same files always make the same zip. */
export const zipped = Effect.fnUntraced(function* (
  files: readonly { readonly name: string; readonly text: string }[],
): Effect.fn.Return<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [],
    list: Uint8Array[] = []
  let at = 0
  for (const { name, text } of files) {
    const bytes = new TextEncoder().encode(text),
      packed = yield* through(bytes, new CompressionStream('deflate-raw'), Number.POSITIVE_INFINITY).pipe(
        Effect.catchTags({ Damaged: isOurs, TooMuch: isOurs }),
      ),
      title = new TextEncoder().encode(name)
    // What the head of a file and its line in the list have in common, from "version needed" on.
    const about = new DataView(new ArrayBuffer(26))
    about.setUint16(0, 20, true)
    about.setUint16(2, 0x0800, true)
    about.setUint16(4, 8, true)
    about.setUint16(8, 0x21, true)
    about.setUint32(10, checkOf(bytes), true)
    about.setUint32(14, packed.length, true)
    about.setUint32(18, bytes.length, true)
    about.setUint16(22, title.length, true)
    const head = new Uint8Array(30),
      line = new Uint8Array(46)
    new DataView(head.buffer).setUint32(0, fileSign, true)
    head.set(new Uint8Array(about.buffer), 4)
    const lineView = new DataView(line.buffer)
    lineView.setUint32(0, listSign, true)
    lineView.setUint16(4, 20, true)
    line.set(new Uint8Array(about.buffer), 6)
    lineView.setUint32(42, at, true)
    parts.push(head, title, packed)
    list.push(line, title)
    at += head.length + title.length + packed.length
  }
  const end = new DataView(new ArrayBuffer(22)),
    size = list.reduce((sum, { length }) => sum + length, 0)
  end.setUint32(0, endSign, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, at, true)
  return joined([...parts, ...list, new Uint8Array(end.buffer)], at + size + 22)
})
