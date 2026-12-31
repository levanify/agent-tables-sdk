/** Files and comments. */
import {
  filesIn,
  filesNamed,
  find,
  isPicture,
  isRefusal,
  packFile,
  peopleHere,
  type Refusal,
  refuse,
  sizeText,
  threadsOf,
} from '@agent-tables/engine'
import { text, withDefault } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { action } from '../action.ts'
import { newId } from '../rules/tokens.ts'
import { placeOf } from '../watches.ts'
import { ask, base, changeId, record } from './inputs.ts'
import { sessionOf } from './saving.ts'

/** What fits into a request beside the rest of it, as base64 is a third longer. In bytes. */
const mostForAgents = 8_000_000
function bytesIn(base64: string): Uint8Array | Refusal {
  const text = base64.replaceAll(/\s/g, ''),
    bytes = Buffer.from(text, 'base64'),
    plain = (one: string) => one.replace(/=+$/, '')
  // Letters that are not base64 are skipped without a word, so the same bytes have to give the same text.
  if (plain(bytes.toString('base64')) !== plain(text)) return refuse('invalid', 'The content is not base64')
  return bytes.length > mostForAgents
    ? refuse('too_large', `An agent can add at most ${sizeText(mostForAgents)} at a time`)
    : bytes
}
function textIn(content: Uint8Array): string | undefined {
  if (content.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch {
    return undefined
  }
}

export const fileActions = [
  action(
    {
      name: 'add_file',
      kit: {},
      says: 'Add a file to a files field of a record, after the files it has. To rename, reorder, copy or remove files, write the list of a field with edit_base, each file as read_records gave it.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/files',
    },
    {
      base,
      table: ask.table,
      record: Schema.String.annotate({ description: 'The ID of a record, r_...' }),
      field: Schema.String.annotate({ description: 'The ID or name of a files field' }),
      name: text(300, 1).annotate({ description: 'What the file is called, such as contract.pdf' }),
      content: Schema.String.check(Schema.isMinCodePoints(1)).annotate({
        description: `The content as base64, at most ${sizeText(mostForAgents)} of it`,
      }),
      changeId,
    },
    async ({ bases }, actor, { base, table: tableName, record, field: fieldName, name, content, changeId }) => {
      const now = await bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const table = find('table', now.base.tables, tableName)
      if (isRefusal(table)) return table
      const field = find('field', table.fields, fieldName),
        row = table.records[record]
      if (isRefusal(field)) return field
      if (field.kind !== 'files') return refuse('invalid', `${field.name} does not hold files`)
      if (row === undefined) return refuse('not_there', `There is no record ${record} in ${table.name}`)
      const bytes = bytesIn(content)
      if (isRefusal(bytes)) return bytes
      const file = await bases.addFile(actor, base, name, bytes)
      if (isRefusal(file)) return file
      const files = [...filesIn(row.values[field.id]), file].map(packFile),
        edits = [{ edit: 'setValues', table: table.id, records: [{ id: record, values: { [field.id]: files } }] }]
      const change = await bases.edit(actor, base, {
        changeId: changeId ?? newId(''),
        says: `Add the file ${file.name}`.slice(0, 300),
        edits,
        baseRevision: now.revision,
        session: sessionOf(actor),
      })
      // Sent a second time, the change is the one from before, with the file it added then.
      return isRefusal(change)
        ? change
        : {
            revision: change.revision,
            change: change.id,
            file: filesNamed(change.puts.map(({ after }) => after)).at(-1),
          }
    },
  ),
  action(
    {
      name: 'read_file',
      kit: {},
      says: 'The content of a file that read_records shows: as text if it is text, else as base64.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/files/:file',
    },
    { base, file: Schema.String.annotate({ description: 'The ID of a file, x_...' }) },
    async ({ bases }, actor, { base, file: id }) => {
      const kept = await bases.readFile(actor, base, id)
      if (isRefusal(kept)) return kept
      const { file } = kept
      if (file.size > mostForAgents)
        return refuse('too_large', `${file.name} is larger than ${sizeText(mostForAgents)}. A person can download it`)
      const content = await kept.content(),
        text = isPicture(file) ? undefined : textIn(content)
      return { file, ...(text === undefined ? { content: Buffer.from(content).toString('base64') } : { text }) }
    },
  ),
  action(
    {
      name: 'record_comments',
      says: 'The comments on a record in threads, and the people of this base. In a comment, <@person> is a person who is mentioned. Write with the edits addComment, changeComment, reactToComment, setCommentDone and deleteComment, and with add_comment_file.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/comments',
    },
    { base, table: ask.table, record },
    async ({ bases, inbox }, actor, { base, table: name, record }) => {
      const open = await bases.open(actor, base)
      if (isRefusal(open)) return open
      const now = open.base,
        table = find('table', now.tables, name)
      if (isRefusal(table)) return table
      if (table.records[record] === undefined)
        return refuse('not_there', `There is no record ${record} in ${table.name}`)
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
        watching: (await inbox.watched(actor, base)).includes(placeOf(table.id, record)),
      }
    },
  ),
  action(
    {
      name: 'add_comment_file',
      says: 'Comment on a record with a file, or add the file to a comment of this person. To rename or remove files, write their list with the edit changeComment. read_file reads one.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/comments/files',
    },
    {
      base,
      table: ask.table,
      record,
      comment: Schema.optional(Schema.String).annotate({
        description: 'The comment to add it to, c_.... Makes a new one if left out',
      }),
      text: text(10_000).pipe(withDefault('')).annotate({ description: 'What a new comment says. It can be blank' }),
      replyTo: Schema.optional(Schema.String).annotate({ description: 'The comment that a new one answers' }),
      name: text(300, 1).annotate({ description: 'What the file is called, such as photo.png' }),
      content: Schema.String.check(Schema.isMinCodePoints(1)).annotate({
        description: `The content as base64, at most ${sizeText(mostForAgents)} of it`,
      }),
      changeId,
    },
    async ({ bases }, actor, { base, table: tableName, record, comment, text, replyTo, name, content, changeId }) => {
      const now = await bases.open(actor, base, 'commenter')
      if (isRefusal(now)) return now
      const table = find('table', now.base.tables, tableName)
      if (isRefusal(table)) return table
      const found = comment === undefined ? undefined : now.base.comments[comment]
      if (comment !== undefined && (found?.table !== table.id || found.record !== record))
        return refuse('not_there', `There is no comment ${comment} on this record`)
      if (table.records[record] === undefined)
        return refuse('not_there', `There is no record ${record} in ${table.name}`)
      const bytes = bytesIn(content)
      if (isRefusal(bytes)) return bytes
      const file = await bases.addFile(actor, base, name, bytes)
      if (isRefusal(file)) return file
      const files = [...filesIn(found?.files), file].map(packFile),
        answers = replyTo === undefined ? {} : { replyTo }
      const change = await bases.edit(actor, base, {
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
      if (isRefusal(change)) return change
      return {
        revision: change.revision,
        change: change.id,
        comment: change.puts[0]?.at.split('/')[1],
        file: filesNamed(change.puts.map(({ after }) => after)).at(-1),
      }
    },
  ),
] as const
