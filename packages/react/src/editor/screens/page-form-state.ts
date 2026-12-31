import { type HeldFile, mostAsked, packFile } from '@agent-tables/engine'
import type { Draft } from '../../cells/draft.tsx'
import type { Update } from '../../program.ts'
import { say } from '../../words/say.ts'

type Packed = readonly string[]
/** A form on a page while somebody fills it in. */
export interface Model {
  readonly answers: Draft
  /** Whether questions say that they need an answer. */
  readonly isChecked: boolean
  /** How many records were added so far. */
  readonly added: number
  /** The question whose files are on their way. */
  readonly adding: string | undefined
}
export type Message =
  | { readonly is: 'answer'; readonly field: string; readonly value: Draft[string] }
  /** With how many files the answer has already. */
  | { readonly is: 'add files'; readonly field: string; readonly files: readonly File[]; readonly has: number }
  | { readonly is: 'files added'; readonly field: string; readonly files: readonly HeldFile[] }
  /** Something that is needed has no answer yet. */
  | { readonly is: 'not whole' }
  | { readonly is: 'sent' }
export type Command =
  | { readonly do: 'add files'; readonly field: string; readonly files: readonly File[] }
  | { readonly do: 'say'; readonly text: string }
  /** Puts the keyboard where the first answer is needed. */
  | { readonly do: 'show wrong' }
export const start: Model = { answers: {}, isChecked: false, added: 0, adding: undefined }
export const update: Update<Model, Message, Command> = (model, message) => {
  const { answers } = model
  switch (message.is) {
    case 'answer':
      return [{ ...model, answers: { ...answers, [message.field]: message.value } }, []]
    case 'add files': {
      const { field, has } = message,
        files = message.files.slice(0, mostAsked - has),
        text = say('At most {count} files can be added here', { count: mostAsked }),
        full: readonly Command[] = files.length < message.files.length ? [{ do: 'say', text }] : []
      return [{ ...model, adding: field }, [...full, { do: 'add files', field, files }]]
    }
    case 'files added': {
      const { field, files } = message,
        before = (answers[field] ?? []) as Packed
      return [
        { ...model, adding: undefined, answers: { ...answers, [field]: [...before, ...files.map(packFile)] } },
        [],
      ]
    }
    case 'not whole':
      return [{ ...model, isChecked: true }, [{ do: 'show wrong' }]]
    case 'sent':
      return [{ ...model, answers: {}, isChecked: false, added: model.added + 1 }, []]
  }
}
