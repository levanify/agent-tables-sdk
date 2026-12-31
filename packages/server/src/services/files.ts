import { createHash } from 'node:crypto'
import type { Bucket } from '@agent-kit/database'
import {
  Files as Contents,
  Database,
  type DatabaseError,
  type FileTooLarge,
  type StorageUnavailable,
} from '@agent-kit/database/effect'
import {
  aboutContent,
  cleanName,
  filesNamed,
  type HeldFile,
  heldFile,
  type Json,
  type Put,
  packFile,
  sizeText,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Clock, Context, Effect, Layer } from 'effect'
import { orRefuse, type Refused, refuse, type TooLarge } from '../data/refusals.ts'
import { fromJson } from '../data/stored.ts'
import { type FileLimits, type Kept, notAdded, usualLimits } from '../rules/files.ts'
import { momentOf } from '../rules/moments.ts'
import { newId } from '../rules/tokens.ts'
import { moment } from './moment.ts'
import { Turns } from './turns.ts'

/** How long a file may wait to be put in a record or a comment. After that nobody can have it any more. */
const waits = 24 * 60 * 60 * 1000
const aboutIn = stored(heldFile)
const keptIn = (row: Readonly<Record<string, unknown>>): Kept => ({
  file: aboutIn(fromJson(String(row.about))),
  hash: String(row.hash),
})
type Storage = DatabaseError | StorageUnavailable

/**
 * The content of files. A base only names them. Callers have checked access to the base.
 *
 * A file that was ever in a record or a comment stays, because undo, restore and history can bring it back. One
 * that never got into any goes after a day.
 */
export class Files extends Context.Service<
  Files,
  {
    readonly limits: FileLimits
    /** What a file will be called and is, going by its content. */
    readonly about: (givenName: string, content: Uint8Array) => Omit<HeldFile, 'id' | 'size'>
    /** `also` is part of the same transaction. It may refuse before anything is kept, and note more about the file. */
    readonly add: (
      base: string,
      person: string,
      givenName: string,
      content: Uint8Array,
      also?: {
        readonly refuses: Effect.Effect<void, Refused | DatabaseError>
        readonly note: (id: string) => Effect.Effect<unknown, DatabaseError>
      },
    ) => Effect.Effect<HeldFile, Refused | Storage | FileTooLarge>
    /** Deletes the files that waited too long, of all bases, and what is left of uploads that failed. */
    readonly tidy: Effect.Effect<void, Storage>
    readonly find: (base: string, id: string) => Effect.Effect<Kept | undefined, DatabaseError>
    /** Whether this person just added it, and no record has it yet. */
    readonly isNewOf: (base: string, id: string, person: string) => Effect.Effect<boolean, DatabaseError>
    readonly content: (kept: Kept) => Effect.Effect<Uint8Array<ArrayBuffer>, Storage>
    /** Refuses a change that names a file which was not added to this base, or that lies about one. */
    readonly allow: (base: string, puts: readonly Put[]) => Effect.Effect<void, Refused | DatabaseError>
    /** Whether the files of these records, which are in another base, still fit into this one. */
    readonly hasRoom: (to: string, tree: Json) => Effect.Effect<boolean, DatabaseError>
    /**
     * Lets another base have the files that these records name. Those of comments stay behind with them. They share
     * the content.
     */
    readonly share: (from: string, to: string, tree: Json) => Effect.Effect<void, DatabaseError>
  }
>()('tables/Files') {
  static readonly layer = ({
    bucket,
    limits = usualLimits,
  }: {
    readonly bucket?: Bucket | undefined
    readonly limits?: FileLimits | undefined
  } = {}) =>
    Layer.effect(
      Files,
      Effect.gen(function* () {
        const db = yield* Database,
          turns = yield* Turns,
          // In the database or in a bucket, by the print of the content.
          contents = yield* Contents

        const about = (givenName: string, content: Uint8Array) => {
          const name = cleanName(givenName)
          return { name, ...aboutContent(content, name) }
        }
        /** Until when a file that nobody used has to be here to count. */
        const since = Effect.map(Clock.currentTimeMillis, (now) => momentOf(now - waits))
        const has = (hash: string) =>
          Effect.map(db.one('SELECT 1 FROM files WHERE key = $1', [hash]), (row) => row !== undefined)
        const held = Effect.fnUntraced(function* (base: string) {
          const row = yield* db.one(
            'SELECT sum(size) AS held FROM base_files WHERE base = $1 AND (used OR added >= $2)',
            [base, yield* since],
          )
          return Number(row?.held ?? 0)
        })
        const hasRoomFor = Effect.fnUntraced(function* (
          base: string,
          { name, size }: HeldFile,
        ): Effect.fn.Return<void, TooLarge | DatabaseError> {
          if ((yield* held(base)) + size > limits.base)
            return yield* refuse(
              'too_large',
              `The files of a base take at most ${sizeText(limits.base)}, with those that its history keeps. There is no room for ${name}`,
            )
        })
        /** Also locks `wanted`, the content that is to be added, so that nobody deletes or adds it at the same time. */
        const forgetUnused = Effect.fnUntraced(function* (base: string, wanted?: string) {
          const gone = yield* db.all(
            'DELETE FROM base_files WHERE base = $1 AND NOT used AND added < $2 RETURNING hash',
            [base, yield* since],
          )
          const hashes = new Set([
            ...gone.map((row) => String((row as { readonly hash?: unknown }).hash)),
            ...(wanted === undefined ? [] : [wanted]),
          ])
          // In the same order everywhere, so that two bases never wait for each other.
          for (const hash of [...hashes].sort()) {
            yield* db.lock(`content:${hash}`)
            if (
              hash !== wanted &&
              (yield* db.one('SELECT 1 FROM base_files WHERE hash = $1 LIMIT 1', [hash])) === undefined
            )
              yield* contents.remove(hash)
          }
        })

        return Files.of({
          limits,
          about,
          add: Effect.fn('Files.add')(function* (base, person, givenName, content, also) {
            const known = about(givenName, content),
              { name } = known
            if (content.length === 0) return yield* refuse('invalid', `${name} is empty`)
            if (content.length > limits.file)
              return yield* refuse('too_large', `${name} is larger than ${sizeText(limits.file)}`)
            const file: HeldFile = { id: newId('x_'), size: content.length, ...known },
              hash = createHash('sha256').update(content).digest('hex')
            const allowed = (also?.refuses ?? Effect.void).pipe(Effect.andThen(hasRoomFor(base, file)))
            for (;;) {
              // Sending the content can take a while, so that happens first, and not for a file that will be refused.
              yield* allowed
              const upload = (yield* has(hash)) ? undefined : yield* contents.upload(content)
              const added = yield* turns.save(
                base,
                Effect.gen(function* () {
                  yield* forgetUnused(base, hash)
                  yield* allowed
                  if (!(yield* has(hash))) {
                    // It was there a moment ago, and the last base that had it let it go.
                    if (upload === undefined) return undefined
                    yield* upload.save(hash)
                  }
                  yield* db.run(
                    `INSERT INTO base_files (base, id, about, size, hash, added, used, person)
                     VALUES ($1, $2, $3, $4, $5, $6, false, $7)`,
                    [...[base, file.id, packFile(file), file.size, hash], ...[yield* moment, person]],
                  )
                  if (also !== undefined) yield* also.note(file.id)
                  return file
                }),
              )
              if (added !== undefined) return added
            }
          }),
          tidy: Effect.gen(function* () {
            for (const { base } of yield* db.all<{ base: string }>(
              'SELECT DISTINCT base FROM base_files WHERE NOT used AND added < $1',
              [yield* since],
            ))
              yield* turns.save(base, forgetUnused(base))
            yield* contents.sweep
          }),
          find: (base, id) =>
            Effect.map(db.one('SELECT about, hash FROM base_files WHERE base = $1 AND id = $2', [base, id]), (row) =>
              row === undefined ? undefined : keptIn(row),
            ),
          isNewOf: (base, id, person) =>
            Effect.map(
              db.one('SELECT 1 FROM base_files WHERE base = $1 AND id = $2 AND NOT used AND person = $3', [
                ...[base, id, person],
              ]),
              (row) => row !== undefined,
            ),
          content: Effect.fnUntraced(function* ({ hash }) {
            const content = yield* contents.read(hash)
            if (content === undefined) return yield* Effect.die(new Error('This file has no content'))
            return content as Uint8Array<ArrayBuffer>
          }),
          allow: Effect.fnUntraced(function* (base, puts): Effect.fn.Return<void, Refused | DatabaseError> {
            const named = filesNamed(puts.map(({ after }) => after))
            if (named.length === 0) return
            const ids = [...new Set(named.map(({ id }) => id))]
            const rows = yield* db.all<Record<string, unknown>>(
                'SELECT id, about, hash FROM base_files WHERE base = $1 AND id = ANY($2)',
                [base, ids],
              ),
              kept = new Map(rows.map((row) => [String(row.id), keptIn(row)]))
            // Only the name is for people to change.
            const said = (file: HeldFile) => packFile({ ...file, name: '' })
            for (const file of named) {
              const own = kept.get(file.id)
              if (own === undefined) return yield* orRefuse(notAdded(file.name))
              if (said(own.file) !== said(file))
                return yield* refuse(
                  'invalid',
                  `Only the name of ${file.name} can be changed. Write the rest as it was read`,
                )
            }
            yield* db.run('UPDATE base_files SET used = true WHERE base = $1 AND id = ANY($2) AND NOT used', [
              base,
              ids,
            ])
          }),
          hasRoom: Effect.fnUntraced(function* (to, tree) {
            const more = new Map(filesNamed(tree).map(({ id, size }) => [id, size]))
            if (more.size === 0) return true
            for (const { id } of yield* db.all<{ id: string }>(
              'SELECT id FROM base_files WHERE base = $1 AND id = ANY($2)',
              [to, [...more.keys()]],
            ))
              more.delete(id)
            return more.values().reduce((sum, size) => sum + size, yield* held(to)) <= limits.base
          }),
          share: (from, to, tree) =>
            Effect.asVoid(
              db.run(
                `INSERT INTO base_files (base, id, about, size, hash, added, used)
                 SELECT $1, id, about, size, hash, added, true FROM base_files WHERE base = $2 AND id = ANY($3)
                 ON CONFLICT DO NOTHING`,
                [to, from, [...new Set(filesNamed(tree).map(({ id }) => id))]],
              ),
            ),
        })
      }),
    ).pipe(Layer.provide(Contents.layer(bucket)))
}
