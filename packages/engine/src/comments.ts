import { filesIn } from './files.ts'
import type { Base, Comment } from './model.ts'

const mostWords = 300

const mention = /<@([A-Za-z]_[A-Za-z0-9]{1,60})>/g
/** The IDs of the people a comment mentions. */
export const mentionsIn = (text: string): readonly string[] => [
  ...new Set([...text.matchAll(mention)].map(([, id]) => id ?? '')),
]
/** Splits a comment into text and the people in it, each with the name they have now. */
export function commentParts(
  text: string,
  nameOf: (person: string) => string | undefined,
): readonly { readonly text: string; readonly person?: string }[] {
  const parts: { text: string; person?: string }[] = []
  let from = 0
  for (const { 0: whole, 1: person = '', index } of text.matchAll(mention)) {
    if (index > from) parts.push({ text: text.slice(from, index) })
    parts.push({ text: `@${nameOf(person) ?? 'somebody'}`, person })
    from = index + whole.length
  }
  if (from < text.length) parts.push({ text: text.slice(from) })
  return parts
}
/** A comment on one line, for where there is no room for all of it: its text, or the names of its files. */
export function commentWords({ text, files }: Pick<Comment, 'text' | 'files'>, { people = {} }: Base): string {
  const words = commentParts(text, (id) => people[id]?.name)
    .map((part) => part.text)
    .join('')
    .replaceAll(/\s+/g, ' ')
  const shown =
    words === ''
      ? filesIn(files)
          .map(({ name }) => name)
          .join(', ')
      : words
  return shown.length > mostWords ? `${shown.slice(0, mostWords).toWellFormed()}…` : shown
}
interface Named {
  readonly id: string
  readonly name: string
}
/** Turns "@Ann" into the ID of Ann, for people who write names. */
export function withMentions(text: string, people: readonly Named[]): string {
  // The longest name first, so "@Ann Lee" is not taken for "@Ann".
  const byLength = [...people].filter(({ name }) => name !== '').sort((a, b) => b.name.length - a.name.length)
  let left = text,
    done = ''
  while (left !== '') {
    const at = left.indexOf('@')
    if (at < 0) break
    const after = left.slice(at + 1),
      person = byLength.find(
        ({ name }) =>
          after.toLowerCase().startsWith(name.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(after.slice(name.length)),
      )
    done += left.slice(0, at) + (person === undefined ? '@' : `<@${person.id}>`)
    left = after.slice(person?.name.length ?? 0)
  }
  return done + left
}
export interface Thread {
  readonly id: string
  readonly done: boolean
  /** The first one and its answers, oldest first. */
  readonly comments: readonly Comment[]
}
/** The threads on a record. When the first comment is deleted, its answers stay together. */
export function threadsOf(base: Base, table: string, record: string): readonly Thread[] {
  const threads = new Map<string, Comment[]>()
  const all = Object.values(base.comments)
    .filter((one) => one.table === table && one.record === record)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))
  for (const comment of all) {
    const id = comment.replyTo ?? comment.id,
      thread = threads.get(id)
    if (thread === undefined) threads.set(id, [comment])
    else thread.push(comment)
  }
  return [...threads].map(([id, comments]) => ({
    id,
    done: (comments.find((one) => one.id === id) ?? comments[0])?.done === true,
    comments,
  }))
}
