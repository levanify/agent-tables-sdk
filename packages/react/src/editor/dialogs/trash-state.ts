import type { Update } from '../../program.ts'
import { say, sayCount } from '../../words/say.ts'

interface Item {
  readonly item: string
  readonly name: string
}
/** What somebody chose in the trash, and what came of bringing it back. */
export interface Model {
  readonly chosen: readonly string[]
  readonly isBusy: boolean
  readonly problem: string | undefined
  /** What came back, and then line by line what did not. */
  readonly told: readonly string[]
}
export type Message =
  | { readonly is: 'choose'; readonly item: string; readonly on: boolean }
  /** With what is in the trash now, because something that was chosen may be gone from it. */
  | { readonly is: 'bring back'; readonly from: readonly Item[] }
  | { readonly is: 'brought back'; readonly says: string; readonly missing: readonly string[] }
  | { readonly is: 'read again' }
  | { readonly is: 'not brought back'; readonly problem: string }
export interface Command {
  readonly do: 'bring back'
  readonly items: readonly string[]
  /** What to say when it is done. */
  readonly says: string
}
export const start: Model = { chosen: [], isBusy: false, problem: undefined, told: [] }
export const readyIn = ({ chosen }: Model, from: readonly Item[]): readonly Item[] =>
  from.filter(({ item }) => chosen.includes(item))
export const update: Update<Model, Message, Command> = (model, message) => {
  const { chosen } = model
  switch (message.is) {
    case 'choose': {
      const { item, on } = message
      return [{ ...model, chosen: on ? [...chosen, item] : chosen.filter((one) => one !== item) }, []]
    }
    case 'bring back': {
      const ready = readyIn(model, message.from)
      if (model.isBusy || ready.length === 0) return [model, []]
      const says =
        ready.length === 1
          ? say('Brought back {name}.', { name: ready[0]?.name || say('a record') })
          : sayCount(ready.length, 'Brought back {count} thing.', 'Brought back {count} things.')
      return [
        { ...model, isBusy: true, problem: undefined },
        [{ do: 'bring back', items: ready.map(({ item }) => item), says }],
      ]
    }
    case 'brought back': {
      const { says, missing } = message
      return [
        {
          ...model,
          chosen: [],
          told: missing.length === 0 ? [says] : [`${says} ${say('This is missing:')}`, ...missing],
        },
        [],
      ]
    }
    case 'read again':
      return [{ ...model, isBusy: false }, []]
    case 'not brought back':
      return [{ ...model, isBusy: false, problem: message.problem }, []]
  }
}
