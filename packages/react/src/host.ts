import type { Base, PersonHere, RawEdit, Refusal, Role } from '@agent-tables/engine'
import { useSyncExternalStore } from 'react'

export interface Notice {
  readonly id: string
  readonly message: string
}
export interface BaseView {
  readonly id: string
  readonly title: string
  readonly base: Base
  readonly revision: number
  readonly role: Role
  readonly me: { readonly id: string; readonly name: string }
  readonly people: readonly PersonHere[]
  /** How many edits are still on their way. */
  readonly waiting: number
  readonly connected: boolean
  readonly closed: 'deleted' | 'no_access' | 'signed_out' | undefined
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly notices: readonly Notice[]
}
export interface Run {
  readonly at: string
  readonly workflow: string
  readonly records: number
  readonly problem: string | null
}
/** Where a base lives. The editor needs nothing else. */
export interface BaseHost {
  readonly subscribe: (listener: () => void) => () => void
  /** The same object until something changes. */
  readonly view: () => BaseView
  /** Shows at once. Gives a refusal if it cannot be done. */
  readonly edit: (edits: readonly RawEdit[], says: string) => Refusal | undefined
  readonly undo: () => Promise<void>
  readonly redo: () => Promise<void>
  readonly say: (message: string) => void
  readonly forget: (notice: string) => void
  /** The address where people fill in a form. Without it, forms cannot be shared from here. */
  readonly formAddress?: (form: string) => string
  /** What workflows did lately. */
  readonly runs?: () => Promise<readonly Run[]>
  /** Hosts that workflows may send to. */
  readonly sendTo?: readonly string[]
}
export const useBase = (host: BaseHost): BaseView => useSyncExternalStore(host.subscribe, host.view)
export const newId = (): string => crypto.randomUUID().replaceAll('-', '')
