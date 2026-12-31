/** Files and comments. */

import { reply } from '@agent-kit/product/effect'
import {
  filesIn,
  filesNamed,
  find,
  isPicture,
  packFile,
  peopleHere,
  sizeText,
  type Table,
  threadsOf,
} from '@agent-tables/engine'
import { text, withDefault } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { orRefuse, refuse } from '../data/refusals.ts'
import { placeOf } from '../rules/news.ts'
import { newId } from '../rules/tokens.ts'
import { Bases } from '../services/bases.ts'
import { Catalog } from '../services/catalog.ts'
import { Changes } from '../services/changes.ts'
import { Files } from '../services/files.ts'
import { Inbox } from '../services/inbox.ts'
import { act } from './action.ts'
import { ask, base, changeId, record } from './inputs.ts'
import { sessionOf } from './saving.ts'
import { changed, file, named, optional } from './shapes.ts'

/** What fits into a request beside the rest of it, as base64 is a third longer. In bytes. */
const mostForAgents = 8_000_000
const bytesIn = Effect.fnUntraced(function* (base64: string) {
  const text = base64.replaceAll(/\s/g, ''),
    bytes = Buffer.from(text, 'base64'),
    plain = (one: string) => one.replace(/=+$/, '')
  // Letters that are not base64 are skipped without a word, so the same bytes have to give the same text.
  if (plain(bytes.toString('base64')) !== plain(text)) return yield* refuse('invalid', 'The content is not base64')
  return bytes.length > mostForAgents
    ? yield* refuse('too_large', `An agent can add at most ${sizeText(mostForAgents)} at a time`)
    : bytes
})
function textIn(content: Uint8Array): string | undefined {
  if (content.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch {
    return undefined
  }
}
const rowIn = (table: Table, record: string) => {
  const row = table.records[record]
  return row === undefined ? refuse('not_there', `There is no record ${record} in ${table.name}`) : Effect.succeed(row)
}
const content = Schema.String.check(Schema.isMinCodePoints(1)).annotate({
  description: `The content as base64, at most ${sizeText(mostForAgents)} of it`,
})
const thread = Schema.Struct({
  done: Schema.Boolean,
  comments: Schema.Array(
    Schema.Struct({
      ...{ id: Schema.String, by: Schema.String, byName: Schema.String, at: Schema.String },
      ...{ edited: optional(Schema.String), text: Schema.String, files: optional(Schema.Array(file)) },
      reactions: Schema.Array(Schema.Struct({ with: Schema.String, byName: Schema.String })),
    }),
  ),
})

export const fileActions = [
  act({
    name: 'add_file',
    description:
      'Add a file to a files field of a record, after the files it has. To rename, reorder, copy or remove files, write the list of a field with edit_base, each file as read_records gave it.',
    scope: 'write',
    path: '/bases/:base/files',
    kit: {},
    input: {
      base,
      table: ask.table,
      record: Schema.String.annotate({ description: 'The ID of a record, r_...' }),
      field: Schema.String.annotate({ description: 'The ID or name of a files field' }),
      name: text(300, 1).annotate({ description: 'What the file is called, such as contract.pdf' }),
      content,
      changeId,
    },
    answer: Schema.Struct({ ...changed, file: optional(file) }),
    run: Effect.fnUntraced(function* (asked, actor) {
      const { base, record, name, content, changeId } = asked
      const now = yield* (yield* Bases).open(actor, base, 'editor'),
        table = yield* orRefuse(find('table', now.base.tables, asked.table)),
        field = yield* orRefuse(find('field', table.fields, asked.field))
      if (field.kind !== 'files') return yield* refuse('invalid', `${field.name} does not hold files`)
      const row = yield* rowIn(table, record),
        file = yield* (yield* Catalog).addFile(actor, base, name, yield* bytesIn(content)),
        files = [...filesIn(row.values[field.id]), file].map(packFile)
      const change = yield* (yield* Changes).edit(actor, base, {
        changeId: changeId ?? newId(''),
        says: `Add the file ${file.name}`.slice(0, 300),
        edits: [{ edit: 'setValues', table: table.id, records: [{ id: record, values: { [field.id]: files } }] }],
        baseRevision: now.revision,
        session: sessionOf(actor),
      })
      return {
        revision: change.revision,
        change: change.id,
        // Sent a second time, the change is the one from before, with the file it added then.
        file: filesNamed(change.puts.map(({ after }) => after)).at(-1),
      }
    }),
  }),
  act({
    name: 'read_file',
    description: 'The content of a file that read_records shows: as text if it is text, else as base64.',
    scope: 'read',
    path: '/bases/:base/files/:file',
    kit: {},
    input: { base, file: Schema.String.annotate({ description: 'The ID of a file, x_...' }) },
    answer: Schema.Struct({ file, content: optional(Schema.String), text: optional(Schema.String) }),
    run: Effect.fnUntraced(function* ({ base, file: id }, actor) {
      const kept = yield* (yield* Bases).readFile(actor, base, id),
        { file } = kept
      if (file.size > mostForAgents)
        return yield* refuse(
          'too_large',
          `${file.name} is larger than ${sizeText(mostForAgents)}. A person can download it`,
        )
      const bytes = yield* (yield* Files).content(kept),
        text = isPicture(file) ? undefined : textIn(bytes)
      if (text !== undefined) return { file, text }
      const content = Buffer.from(bytes).toString('base64')
      if (!isPicture(file)) return { file, content }
      // An agent sees a picture, and not a long text.
      const picture = { type: 'image' as const, data: content, mimeType: file.type }
      const shown = [{ type: 'text' as const, text: JSON.stringify({ file }) }, picture]
      return reply({ file, content }, { content: shown, structured: false })
    }),
  }),
  act({
    name: 'record_comments',
    description:
      'The comments on a record in threads, and the people of this base. In a comment, <@person> is a person who is mentioned. Write with the edits addComment, changeComment, reactToComment, setCommentDone and deleteComment, and with add_comment_file.',
    scope: 'read',
    path: '/bases/:base/comments',
    input: { base, table: ask.table, record },
    answer: Schema.Struct({
      threads: Schema.Array(thread),
      people: Schema.Array(named),
      watching: Schema.Boolean,
    }),
    run: Effect.fnUntraced(function* ({ base, table: name, record }, actor) {
      const now = (yield* (yield* Bases).open(actor, base)).base,
        table = yield* orRefuse(find('table', now.tables, name))
      yield* rowIn(table, record)
      return {
        threads: threadsOf(now, table.id, record).map(({ done, comments }) => ({
          done,
          comments: comments.map(({ id, by, byName, at, edited, text, files, reactions = {} }) => ({
            id,
            by,
            byName,
            at,
            ...(edited === undefined ? {} : { edited }),
            text,
            ...(files === undefined ? {} : { files: filesIn(files) }),
            reactions: Object.values(reactions).map(({ with: word, byName }) => ({ with: word, byName })),
          })),
        })),
        people: peopleHere(now).map(({ id, name }) => ({ id, name })),
        watching: (yield* (yield* Inbox).watched(actor, base)).includes(placeOf(table.id, record)),
      }
    }),
  }),
  act({
    name: 'add_comment_file',
    description:
      'Comment on a record with a file, or add the file to a comment of this person. To rename or remove files, write their list with the edit changeComment. read_file reads one.',
    scope: 'write',
    path: '/bases/:base/comments/files',
    input: {
      base,
      table: ask.table,
      record,
      comment: Schema.optional(Schema.String).annotate({
        description: 'The comment to add it to, c_.... Makes a new one if left out',
      }),
      text: text(10_000).pipe(withDefault('')).annotate({ description: 'What a new comment says. It can be blank' }),
      replyTo: Schema.optional(Schema.String).annotate({ description: 'The comment that a new one answers' }),
      name: text(300, 1).annotate({ description: 'What the file is called, such as photo.png' }),
      content,
      changeId,
    },
    answer: Schema.Struct({ ...changed, comment: optional(Schema.String), file: optional(file) }),
    run: Effect.fnUntraced(function* (asked, actor) {
      const { base, record, comment, text, replyTo, name, content, changeId } = asked
      const now = yield* (yield* Bases).open(actor, base, 'commenter'),
        table = yield* orRefuse(find('table', now.base.tables, asked.table)),
        found = comment === undefined ? undefined : now.base.comments[comment]
      if (comment !== undefined && (found?.table !== table.id || found.record !== record))
        return yield* refuse('not_there', `There is no comment ${comment} on this record`)
      yield* rowIn(table, record)
      const file = yield* (yield* Catalog).addFile(actor, base, name, yield* bytesIn(content)),
        files = [...filesIn(found?.files), file].map(packFile),
        answers = replyTo === undefined ? {} : { replyTo }
      const change = yield* (yield* Changes).edit(actor, base, {
        changeId: changeId ?? newId(''),
        says: `Comment with the file ${file.name}`.slice(0, 300),
        edits: [
          found === undefined
            ? { edit: 'addComment', table: table.id, record, text, files, ...answers }
            : { edit: 'changeComment', comment: found.id, files },
        ],
        baseRevision: now.revision,
        session: sessionOf(actor),
      })
      return {
        revision: change.revision,
        change: change.id,
        comment: change.puts[0]?.at.split('/')[1],
        file: filesNamed(change.puts.map(({ after }) => after)).at(-1),
      }
    }),
  }),
] as const
