import type { Draft } from '../../cells/draft.tsx'
import type { Update } from '../../program.ts'

/** A record in another table that is made along with a new one. */
interface Linked {
  readonly key: string
  /** The link that leads to it. */
  readonly field: string
  readonly values: Draft
}
/** A template while somebody makes or changes it. */
export interface Model {
  readonly name: string
  readonly values: Draft
  readonly linked: readonly Linked[]
  readonly problem: string | undefined
}
export type Message =
  | { readonly is: 'name'; readonly name: string }
  | { readonly is: 'values'; readonly values: Draft }
  | { readonly is: 'add linked'; readonly key: string; readonly field: string }
  | { readonly is: 'linked values'; readonly key: string; readonly values: Draft }
  | { readonly is: 'leave out'; readonly key: string }
  | { readonly is: 'refused'; readonly problem: string }
export const update: Update<Model, Message> = (model, message) => {
  const { linked } = model
  switch (message.is) {
    case 'name':
      return [{ ...model, name: message.name }, []]
    case 'values':
      return [{ ...model, values: message.values }, []]
    case 'add linked':
      return [{ ...model, linked: [...linked, { key: message.key, field: message.field, values: {} }] }, []]
    case 'linked values': {
      const { key, values } = message
      return [{ ...model, linked: linked.map((one) => (one.key === key ? { ...one, values } : one)) }, []]
    }
    case 'leave out':
      return [{ ...model, linked: linked.filter(({ key }) => key !== message.key) }, []]
    case 'refused':
      return [{ ...model, problem: message.problem }, []]
  }
}
