import type {
  AppName,
  Base,
  HeldFile,
  InTrash,
  PersonHere,
  RawEdit,
  RecordChange,
  Refusal,
  Role,
  Script,
  ScriptAnswer,
} from '@agent-tables/engine'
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
  /** In milliseconds. */
  readonly took?: number | null
  /** How many messages are still to be sent. */
  readonly waiting?: number
  readonly steps?: readonly {
    readonly says: string
    readonly waiting?: number | undefined
    readonly problem?: string | undefined
    readonly again?: string | undefined
  }[]
}
/** What the server keeps outside the base for its workflows, without any secret itself. */
export interface Secrets {
  readonly webhooks: readonly { readonly workflow: string; readonly created: string }[]
  readonly headers: readonly { readonly host: string; readonly name: string }[]
  readonly connections: readonly Connection[]
}
/** A connection to another service. Its address and key stay on the server. */
export interface Connection {
  readonly name: string
  readonly app: AppName
  readonly host: string
}
export interface NewConnection {
  readonly name: string
  readonly app: AppName
  readonly address?: string
  readonly account?: string
  readonly token?: string
}
/** A program that hears about every change. */
export interface ChangeHook {
  readonly hook: string
  readonly host: string
  readonly table?: string | undefined
  readonly addedBy: string
  readonly waiting: number
  readonly problem?: string | undefined
  readonly stopped?: string | undefined
}
/** Where the content of files is kept. A base only names them. */
export interface FileHome {
  /** Keeps a file, so that it can be put in a record. */
  readonly add: (file: File) => Promise<HeldFile | Refusal>
  /** Where its content is, to show or to download. Undefined if it is not there. */
  readonly address: (file: HeldFile, isDownload?: boolean) => string | undefined
}
export interface TrashItem extends InTrash {
  /** What brings it back. */
  readonly item: string
  readonly byName: string
  readonly at: string
}
/** Where a base lives. The editor needs nothing else. */
export interface BaseHost {
  readonly subscribe: (listener: () => void) => () => void
  /** The same object until something changes. */
  readonly view: () => BaseView
  /** Shows at once. Gives a refusal if it cannot be done. */
  readonly edit: (edits: readonly RawEdit[], says: string) => Refusal | undefined
  /** Loads who has this base into `view().base.people`. People come from nowhere else. */
  readonly loadPeople: () => Promise<void>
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
  /** Whether workflows can send email. */
  readonly canMail?: boolean
  /** Without it, files show by name and none can be added. */
  readonly files?: FileHome
  /** Runs a workflow by hand. Throws with the reason if that does not work. */
  readonly press?: (workflow: string, records: readonly string[]) => Promise<void>
  readonly secrets?: () => Promise<Secrets>
  /** A new address for a webhook. It holds a secret, and cannot be read again. */
  readonly makeWebhook?: (workflow: string) => Promise<string>
  /** Keeps a header with a key or password for one host. Null takes it away. */
  readonly setSecret?: (host: string, name: string, value: string | null) => Promise<void>
  /** Keeps a connection, in place of one of the same name. */
  readonly setConnection?: (connection: NewConnection) => Promise<void>
  readonly removeConnection?: (name: string) => Promise<void>
  /** Runs scripts of a workflow that is being tried. Their answers come in the same order. */
  readonly runScripts?: (scripts: readonly Script[]) => Promise<readonly ScriptAnswer[]>
  readonly changeHooks?: () => Promise<readonly ChangeHook[]>
  readonly removeChangeHook?: (hook: string) => Promise<void>
  /** The address that opens one record. */
  readonly recordAddress?: (table: string, record: string) => string
  /** What changed in one record, newest first. `next` is for the changes before these. */
  readonly recordHistory?: (
    table: string,
    record: string,
    before?: number,
  ) => Promise<{ readonly changes: readonly RecordChange[]; readonly next?: number | undefined }>
  /** What was deleted lately. `next` is for the items after these. */
  readonly trash?: (after?: number) => Promise<{
    readonly items: readonly TrashItem[]
    readonly count: number
    readonly next?: number | undefined
  }>
  /** Puts things from the trash back, and says what could not come with them. */
  readonly bringBack?: (items: readonly string[]) => Promise<readonly string[]>
}
export const useBase = (host: BaseHost): BaseView => useSyncExternalStore(host.subscribe, host.view)
export const newId = (): string => crypto.randomUUID().replaceAll('-', '')
