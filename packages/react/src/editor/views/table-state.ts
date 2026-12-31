import type { Update } from '../../program.ts'
import type { Look } from './look.ts'

/** What one person sees of a table. The view that shows is known to the whole editor, and the rest only here. */
export interface Model {
  readonly search: string
  /** Whether the search hides the records without it, or only marks where it is. */
  readonly hides: boolean
  readonly dialog: 'rename' | 'delete' | 'links' | undefined
  /** An extension that shows the records instead of the view. */
  readonly extension: string | undefined
  /** How each view looks for this person until the page is closed, by its ID. */
  readonly looks: Readonly<Record<string, Look>>
}
export type Message =
  | { readonly is: 'search'; readonly words: string }
  | { readonly is: 'hide others'; readonly on: boolean }
  | { readonly is: 'ask'; readonly dialog: Exclude<Model['dialog'], undefined> }
  | { readonly is: 'answered' }
  /** Shows the records in an extension, or in the view again. */
  | { readonly is: 'show in'; readonly extension: string | undefined }
  | { readonly is: 'look'; readonly view: string; readonly look: Look }
export const start: Model = { search: '', hides: true, dialog: undefined, extension: undefined, looks: {} }
export const update: Update<Model, Message> = (model, message) => {
  switch (message.is) {
    case 'search':
      return [{ ...model, search: message.words }, []]
    case 'hide others':
      return [{ ...model, hides: message.on }, []]
    case 'ask':
      return [{ ...model, dialog: message.dialog }, []]
    case 'answered':
      return [{ ...model, dialog: undefined }, []]
    case 'show in':
      return [{ ...model, extension: message.extension }, []]
    case 'look':
      return [{ ...model, looks: { ...model.looks, [message.view]: message.look } }, []]
  }
}
