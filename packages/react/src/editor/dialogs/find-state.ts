import type { Replaced } from '@agent-tables/engine'
import type { Update } from '../../program.ts'

const atOnce = 100
/** What to look for, and which of the finds stay as they are. */
export interface Model {
  readonly find: string
  readonly replace: string
  readonly matchCase: boolean
  readonly whole: boolean
  /** The only field to look in. Empty looks in all of them. */
  readonly only: string
  readonly left: ReadonlySet<string>
  /** How many finds are shown. */
  readonly count: number
}
export type Message =
  | ({ readonly is: 'fill in' } & Partial<Pick<Model, 'find' | 'replace' | 'matchCase' | 'whole' | 'only'>>)
  | { readonly is: 'tick'; readonly key: string; readonly on: boolean }
  | { readonly is: 'show more' }
export const start: Model = {
  ...{ find: '', replace: '', matchCase: false, whole: false, only: '' },
  left: new Set(),
  count: atOnce,
}
export const keyOf = ({ record, field }: Replaced): string => `${record} ${field}`
export const update: Update<Model, Message> = (model, message) => {
  switch (message.is) {
    case 'fill in': {
      const { is: _is, ...parts } = message
      return [{ ...model, ...parts }, []]
    }
    case 'tick': {
      const others = [...model.left].filter((key) => key !== message.key)
      return [{ ...model, left: new Set(message.on ? others : [...others, message.key]) }, []]
    }
    case 'show more':
      return [{ ...model, count: model.count + atOnce }, []]
  }
}
