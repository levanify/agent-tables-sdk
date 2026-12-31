import {
  type Answers,
  type Asked,
  asked,
  type HeldFile,
  isRefusal,
  mostAsked,
  type OpenForm,
  packFile,
  submission,
} from '@agent-tables/engine'
import type { Update } from '../program.ts'
import { say, sayHeard } from '../words/say.ts'
import type { Unfinished } from './unfinished.ts'

type Texts = Readonly<Record<string, string>>
/** A form while somebody fills it in. */
export interface Model {
  readonly answers: Answers
  /** The names of the records that were chosen, by their ID. */
  readonly names: Texts
  /** Whether this browser keeps unfinished answers. */
  readonly isKeeping: boolean
  /** The address of each picture that was added, by the ID of its file. */
  readonly previews: Texts
  /** The question whose files are on their way. */
  readonly adding: string | undefined
  readonly fileProblems: Texts
  readonly state: 'filling' | 'sending' | 'sent'
  readonly at: number
  /** Whether somebody went to another page. The first page does not take the focus. */
  readonly isMoved: boolean
  /** Whether questions say what is wrong with their answers. */
  readonly isChecked: boolean
  readonly problem: string | undefined
}
export type Message =
  | { readonly is: 'answer'; readonly field: string; readonly value: Answers[string]; readonly names?: Texts }
  | { readonly is: 'add files'; readonly to: Asked; readonly files: readonly File[] }
  | { readonly is: 'file added'; readonly field: string; readonly file: HeldFile; readonly preview?: string }
  | { readonly is: 'files done'; readonly field: string; readonly problems: readonly string[] }
  | { readonly is: 'remove file'; readonly field: string; readonly file: HeldFile }
  | { readonly is: 'keep'; readonly on: boolean }
  | { readonly is: 'back' }
  /** Goes to the next page, or sends the form from the last one. */
  | { readonly is: 'go on' }
  /** With the message to show if it did not work. */
  | { readonly is: 'sent'; readonly problem?: string | undefined }
  | { readonly is: 'start again' }
export type Command =
  | {
      readonly do: 'add files'
      readonly field: string
      readonly files: readonly File[]
      readonly problems: readonly string[]
    }
  | { readonly do: 'let go'; readonly previews: readonly string[] }
  | { readonly do: 'keep'; readonly what: Unfinished }
  | { readonly do: 'forget' }
  /** Puts the keyboard where the first answer needs another look. */
  | { readonly do: 'show wrong' }
  | { readonly do: 'send'; readonly answers: Answers }
  | { readonly do: 'go'; readonly to: string }

export const startWith = (start: Answers, unfinished: Unfinished | undefined): Model => ({
  answers: { ...start, ...unfinished?.answers },
  names: unfinished?.names ?? {},
  isKeeping: unfinished !== undefined,
  ...{ previews: {}, adding: undefined, fileProblems: {}, state: 'filling', at: 0, isMoved: false, isChecked: false },
  problem: undefined,
})
/** The files or records in an answer. */
export const textsIn = (answer: Answers[string] | undefined): readonly string[] =>
  Array.isArray(answer) ? answer.filter((one) => typeof one === 'string') : []
export const needsLook = () => say('Some answers need another look')

/** The pages that are asked now, with the one that shows. Answers can take pages away. */
export function pagesOf(open: OpenForm, { answers, at }: Model) {
  const { pages, wrong } = asked(open, answers),
    page = Math.min(at, Math.max(0, pages.length - 1))
  const isWrong = (index: number) =>
    pages[index]?.some(({ questions }) => questions.some(({ field }) => wrong[field.id] !== undefined)) === true
  return { pages, wrong, page, isLast: page >= pages.length - 1, isWrong }
}

/** `start` is what the address gives. `keeps` says whether this form offers to keep answers in the browser. */
export const updateOf =
  (open: OpenForm, start: Answers, keeps: boolean): Update<Model, Message, Command> =>
  (model, message) => {
    const { answers, previews } = model
    const turn = (at: number) => ({ at, isMoved: true })
    switch (message.is) {
      case 'answer': {
        const next = {
          ...model,
          answers: { ...answers, [message.field]: message.value },
          names: message.names ?? model.names,
        }
        const { isKeeping, names } = next
        return [next, isKeeping && keeps ? [{ do: 'keep', what: { answers: next.answers, names } }] : []]
      }
      case 'add files': {
        const { question, field } = message.to
        if (model.adding !== undefined) return [model, []]
        const most = question.most ?? mostAsked,
          room = most - textsIn(answers[field.id]).length,
          tooMany = most === 1 ? say('Send only one file') : say('Send at most {most} files', { most })
        return [
          { ...model, adding: field.id },
          [
            {
              ...{ do: 'add files', field: field.id, files: message.files.slice(0, room) },
              problems: message.files.length > room ? [tooMany] : [],
            },
          ],
        ]
      }
      case 'file added': {
        const { field, file, preview } = message
        return [
          {
            ...model,
            answers: { ...answers, [field]: [...textsIn(answers[field]), packFile(file)] },
            previews: preview === undefined ? previews : { ...previews, [file.id]: preview },
          },
          [],
        ]
      }
      case 'files done': {
        const { field, problems } = message
        return [
          {
            ...model,
            adding: undefined,
            fileProblems: { ...model.fileProblems, [field]: problems.join('. ') },
          },
          [],
        ]
      }
      case 'remove file': {
        const { field, file } = message,
          preview = previews[file.id]
        return [
          {
            ...model,
            answers: { ...answers, [field]: textsIn(answers[field]).filter((one) => one !== packFile(file)) },
          },
          preview === undefined ? [] : [{ do: 'let go', previews: [preview] }],
        ]
      }
      case 'keep': {
        const { names } = model
        return [
          { ...model, isKeeping: message.on },
          !keeps ? [] : [message.on ? { do: 'keep', what: { answers, names } } : { do: 'forget' }],
        ]
      }
      case 'back':
        return [{ ...model, problem: undefined, ...turn(pagesOf(open, model).page - 1) }, []]
      case 'go on': {
        if (model.state !== 'filling' || model.adding !== undefined) return [model, []]
        const { pages, page, isLast, isWrong } = pagesOf(open, model)
        // Going on checks one page. Sending checks them all, and goes back to the first that needs a look.
        const bad = isLast ? pages.findIndex((_, index) => isWrong(index)) : isWrong(page) ? page : -1
        if (bad >= 0) {
          const next = { ...model, isChecked: true, problem: needsLook() }
          return bad === page ? [next, [{ do: 'show wrong' }]] : [{ ...next, ...turn(bad) }, []]
        }
        const next = { ...model, isChecked: false, problem: undefined }
        if (!isLast) return [{ ...next, ...turn(page + 1) }, []]
        const ready = submission(open, answers)
        if (isRefusal(ready)) return [{ ...next, problem: sayHeard(ready.message) }, []]
        return [{ ...next, state: 'sending' }, [{ do: 'send', answers }]]
      }
      case 'sent': {
        const { problem } = message,
          { next } = open.form
        if (problem !== undefined) return [{ ...model, state: 'filling', problem }, []]
        return [
          { ...model, state: 'sent', problem },
          [
            ...(keeps ? [{ do: 'forget' } as const] : []),
            ...(next === undefined ? [] : [{ do: 'go', to: next } as const]),
          ],
        ]
      }
      case 'start again':
        return [
          {
            ...model,
            ...turn(0),
            previews: {},
            answers: start,
            isChecked: false,
            problem: undefined,
            state: 'filling',
          },
          [{ do: 'let go', previews: Object.values(previews) }],
        ]
    }
  }
