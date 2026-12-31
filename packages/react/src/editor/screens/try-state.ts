import type { Json, RawEdit, Refusal, Tried, Workflow } from '@agent-tables/engine'
import type { BaseView } from '../../host.ts'
import type { Update } from '../../program.ts'

/** A workflow that somebody tries out, without anything being saved or sent. */
export interface Model {
  readonly record: string | undefined
  /** The JSON that would come in. */
  readonly data: string
  readonly tried: Tried | Refusal | undefined
  readonly isBusy: boolean
}
/** The workflow and the base as they are on the screen at the press. */
export interface What {
  readonly now: BaseView
  readonly draft: Workflow
  /** The edit that would save the draft, if it differs from what is saved. */
  readonly saving: RawEdit | undefined
  readonly record: string | undefined
}
export type Message =
  | { readonly is: 'pick record'; readonly record: string | undefined }
  | { readonly is: 'type'; readonly data: string }
  | { readonly is: 'try'; readonly what: What }
  | { readonly is: 'tried'; readonly gave: Tried | Refusal }
export interface Command {
  readonly do: 'try'
  readonly what: What
  /** Undefined unless the workflow starts with something that comes in. */
  readonly data: Json | undefined
}
export const start: Model = { record: undefined, data: '{\n  "name": "Ada"\n}', tried: undefined, isBusy: false }
/** Undefined for a text that is not JSON yet. */
export function readData(text: string): { readonly data: Json } | undefined {
  try {
    return { data: JSON.parse(text) as Json }
  } catch {
    return undefined
  }
}
export const update: Update<Model, Message, Command> = (model, message) => {
  switch (message.is) {
    case 'pick record':
      return [{ ...model, record: message.record, tried: undefined }, []]
    case 'type':
      return [{ ...model, data: message.data }, []]
    case 'try': {
      const { what } = message,
        read = what.draft.when === 'webhook' ? readData(model.data) : { data: undefined }
      return model.isBusy || read === undefined
        ? [model, []]
        : [{ ...model, isBusy: true }, [{ do: 'try', what, data: read.data }]]
    }
    case 'tried':
      return [{ ...model, isBusy: false, tried: message.gave }, []]
  }
}
