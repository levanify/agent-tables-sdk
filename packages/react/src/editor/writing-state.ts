import { commentParts, type HeldFile, mostInComment, withMentions } from '@agent-tables/engine'
import type { Update } from '../program.ts'
import { say } from '../words/say.ts'

export interface Named {
  readonly id: string
  readonly name: string
}
/** A comment while somebody writes it. */
export interface Model {
  readonly text: string
  /** Two people may have the same name. The one that was picked is meant. */
  readonly picked: readonly Named[]
  readonly files: readonly HeldFile[]
  /** How many files are on their way. */
  readonly adding: number
  /** What was typed after an @, while people are offered for it. */
  readonly word: string | undefined
  /** Which of them the arrow keys are on. */
  readonly at: number
}
export type Message =
  | { readonly is: 'type'; readonly text: string }
  /** The caret is behind this word with an @, or behind none. */
  | { readonly is: 'look for'; readonly word: string | undefined }
  | { readonly is: 'go to'; readonly at: number }
  /** With the whole text, in which the name stands already. */
  | { readonly is: 'mention'; readonly person: Named; readonly text: string }
  | { readonly is: 'add files'; readonly files: readonly File[] }
  | { readonly is: 'files added'; readonly count: number; readonly files: readonly HeldFile[] }
  | { readonly is: 'remove file'; readonly file: HeldFile }
  | { readonly is: 'sent' }
export type Command =
  { readonly do: 'add files'; readonly files: readonly File[] } | { readonly do: 'say'; readonly text: string }

/** Starts with a comment as it is kept, or with nothing. */
export function startWith(text: string, files: readonly HeldFile[], people: readonly Named[]): Model {
  const known = (id: string) => people.find((person) => person.id === id),
    parts = commentParts(text, (id) => known(id)?.name)
  return {
    // Somebody who has left has no name to type, so the mention stays as it is kept.
    text: parts
      .map((part) => (part.person === undefined || known(part.person) !== undefined ? part.text : `<@${part.person}>`))
      .join(''),
    picked: parts.flatMap(({ person }) => (person === undefined ? [] : (known(person) ?? []))),
    files,
    ...{ adding: 0, word: undefined, at: 0 },
  }
}
export const isReady = ({ adding, text, files }: Model): boolean =>
  adding === 0 && (text.trim() !== '' || files.length > 0)
export const offeredIn = ({ word }: Model, people: readonly Named[]): readonly Named[] =>
  word === undefined ? [] : people.filter(({ name }) => name.toLowerCase().includes(word.toLowerCase())).slice(0, 6)
/** The text as it is kept, with people by their ID. */
export const keptText = ({ text, picked }: Model, people: readonly Named[]): string =>
  withMentions(text, [...picked, ...people])

export const update: Update<Model, Message, Command> = (model, message) => {
  switch (message.is) {
    case 'type':
      return [{ ...model, text: message.text }, []]
    case 'look for':
      return message.word === model.word ? [model, []] : [{ ...model, word: message.word, at: 0 }, []]
    case 'go to':
      return [{ ...model, at: message.at }, []]
    case 'mention':
      return [{ ...model, text: message.text, picked: [message.person, ...model.picked], word: undefined }, []]
    case 'add files': {
      const files = message.files.slice(0, Math.max(0, mostInComment - model.files.length - model.adding)),
        text = say('A comment holds at most {count} files', { count: mostInComment }),
        full: readonly Command[] = files.length < message.files.length ? [{ do: 'say', text }] : []
      return files.length === 0
        ? [model, full]
        : [{ ...model, adding: model.adding + files.length }, [...full, { do: 'add files', files }]]
    }
    case 'files added':
      return [{ ...model, adding: model.adding - message.count, files: [...model.files, ...message.files] }, []]
    case 'remove file':
      return [{ ...model, files: model.files.filter((one) => one !== message.file) }, []]
    case 'sent':
      return [{ ...model, text: '', files: [], picked: [] }, []]
  }
}
