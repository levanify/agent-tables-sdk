import { type Found, isRefusal, type Refusal } from '@agent-tables/engine'
import type { Update } from '../program.ts'
import { sayHeard } from '../words/say.ts'

/** The box in a form that finds records by their names. */
export interface Model {
  readonly words: string
  readonly found: Found | undefined
  /** The one that Enter takes. */
  readonly at: number
  readonly problem: string | undefined
  /** Counts what was asked. Only the last one counts, in whatever order the answers come. */
  readonly turn: number
}
export type Message =
  | { readonly is: 'typed'; readonly words: string }
  /** Looks at once, for somebody who comes to the box or presses Enter. */
  | { readonly is: 'look' }
  | { readonly is: 'found'; readonly turn: number; readonly what: Found | Refusal }
  | { readonly is: 'move'; readonly way: 1 | -1 }
  | { readonly is: 'close' }
  /** The one record that is asked for was chosen. */
  | { readonly is: 'chosen' }
/** Looks for `words` after `wait` milliseconds. Without words nothing is looked for any more. */
export interface Command {
  readonly do: 'look'
  readonly alone: true
  readonly turn: number
  readonly words: string | undefined
  readonly wait: number
}

/** How long somebody has to stop typing before it looks. In milliseconds. */
const pause = 250
export const start: Model = { words: '', found: undefined, at: 0, problem: undefined, turn: 0 }

export const update: Update<Model, Message, Command> = (model, message) => {
  const look = (next: Model, words: string | undefined, wait: number): readonly [Model, readonly Command[]] => {
    const turn = model.turn + 1
    return [{ ...next, turn }, [{ do: 'look', alone: true, turn, words, wait }]]
  }
  switch (message.is) {
    case 'typed':
      return look({ ...model, words: message.words }, message.words, pause)
    case 'look':
      return look(model, model.words, 0)
    case 'found': {
      const { turn, what } = message
      if (turn !== model.turn) return [model, []]
      return [
        isRefusal(what)
          ? { ...model, at: 0, found: undefined, problem: sayHeard(what.message) }
          : { ...model, at: 0, found: what, problem: undefined },
        [],
      ]
    }
    case 'move': {
      const last = (model.found?.records.length ?? 1) - 1
      return [{ ...model, at: message.way === 1 ? Math.min(model.at + 1, last) : Math.max(model.at - 1, 0) }, []]
    }
    case 'close':
      return look({ ...model, found: undefined }, undefined, 0)
    case 'chosen':
      return look({ ...model, found: undefined, words: '' }, undefined, 0)
  }
}
