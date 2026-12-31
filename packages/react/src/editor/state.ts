import { useAtomSet, useAtomValue } from '@effect/atom-react'
import type * as Atom from 'effect/reactivity/Atom'
import { program, type Update } from '../program.ts'

export type Kind = 'table' | 'dashboard' | 'form' | 'workflow'
/** Something in the list beside the page. */
export interface Place {
  readonly kind: Kind
  readonly id: string
}
export interface Opened {
  readonly table: string
  readonly record: string
  /** The records it is shown among, in their order. All of the table if left out. */
  readonly among?: readonly string[]
}
/** The box that is open over the page. */
export type Asking =
  | (Place & { readonly does: 'rename' | 'access' | 'delete' })
  | { readonly does: 'set up page'; readonly page: string }
  | { readonly does: 'set up app' }
  | { readonly does: 'trash' }
  | { readonly does: 'sync' }
/** What one person has open in an editor. It says nothing about the base itself, which others change too. */
export interface Model {
  /** Undefined until something was chosen. What was chosen may be gone, and then the first table shows. */
  readonly chosen: Place | undefined
  /** The view that was picked last in each table. */
  readonly views: Readonly<Record<string, string>>
  readonly opened: Opened | undefined
  /** The records that are chosen in the grid of a view. */
  readonly picked: { readonly view: string; readonly records: readonly string[] }
  readonly asking: Asking | undefined
  readonly isListOpen: boolean
}
export type Message =
  /** Somebody goes to another place. */
  | { readonly is: 'go'; readonly to: Place }
  /** Something was made, and shows. What is open beside it stays. */
  | { readonly is: 'made'; readonly place: Place }
  | { readonly is: 'pick view'; readonly table: string; readonly view: string }
  | { readonly is: 'pick records'; readonly view: string; readonly records: readonly string[] }
  | { readonly is: 'open'; readonly record: Opened }
  | { readonly is: 'close record' }
  | { readonly is: 'ask'; readonly what: Asking }
  | { readonly is: 'answered' }
  | { readonly is: 'show extensions'; readonly on: boolean }

const noRecords = { view: '', records: [] }
export const startWith = (opened: Opened | undefined): Model => ({
  chosen: opened === undefined ? undefined : { kind: 'table', id: opened.table },
  ...{ views: {}, opened, picked: noRecords, asking: undefined, isListOpen: false },
})

export const update: Update<Model, Message> = (model, message) => [react(model, message), []]
function react(model: Model, message: Message): Model {
  switch (message.is) {
    case 'go': {
      const { to } = message,
        { opened } = model,
        staysOpen = to.kind === 'table' && to.id === opened?.table
      return { ...model, chosen: to, picked: noRecords, opened: staysOpen ? opened : undefined }
    }
    case 'made':
      return { ...model, chosen: message.place }
    case 'pick view':
      return { ...model, views: { ...model.views, [message.table]: message.view }, picked: noRecords }
    case 'pick records':
      return { ...model, picked: { view: message.view, records: message.records } }
    case 'open':
      return { ...model, opened: message.record }
    case 'close record':
      return { ...model, opened: undefined }
    case 'ask':
      return { ...model, asking: message.what }
    case 'answered':
      return { ...model, asking: undefined }
    case 'show extensions':
      return { ...model, isListOpen: message.on }
  }
}

/** The editor around the component. Each editor on a page has its own. */
export const editorNow: Atom.Writable<Model, Message> = program(startWith(undefined), update)
export const useTell = (): ((message: Message) => void) => useAtomSet(editorNow)
/** A part of the model, so that a component is not drawn again for the rest of it. */
export const useEditor = <Part>(part: (model: Model) => Part): Part => useAtomValue(editorNow, part)
export const itsAsking = ({ asking }: Model) => asking
export const itsOpened = ({ opened }: Model) => opened
export const itsPicked = ({ picked }: Model) => picked
