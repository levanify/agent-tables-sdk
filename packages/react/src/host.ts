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
import type { AiHome } from './ai-host.ts'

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
  /** Whether some of the base is not theirs to see or change. They then do not change how it is built. */
  readonly limited: boolean
  readonly me: { readonly id: string; readonly name: string }
  readonly people: readonly PersonHere[]
  /** How many edits are still on their way. */
  readonly waiting: number
  readonly connected: boolean
  readonly closed: 'deleted' | 'no_access' | 'signed_out' | undefined
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly notices: readonly Notice[]
  /** The records this person watches, each as t_.../r_.... Undefined where nobody can watch any. */
  readonly watching?: ReadonlySet<string> | undefined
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
  /** Keeps a file, so that it can be put in a record or a comment. */
  readonly add: (file: File) => Promise<HeldFile | Refusal>
  /** Where its content is, to show or to download. Undefined if it is not there. */
  readonly address: (file: HeldFile, isDownload?: boolean) => string | undefined
}
/** Where the pictures of a map come from, such as https://tile.example.com/{z}/{x}/{y}.png. */
export interface MapTiles {
  readonly tiles: string
  /** Who made the map. It is shown in a corner. */
  readonly credit?: string | undefined
}
export interface TrashItem extends InTrash {
  /** What brings it back. */
  readonly item: string
  readonly byName: string
  readonly at: string
}
/** A link that shows one view to anybody who has it. */
export interface ViewLink {
  readonly id: string
  readonly table: string
  readonly view: string
  /** The names of its table and view. */
  readonly name: string
  /** Not there if it cannot be shown again. */
  readonly address?: string | undefined
  /** For showing it inside another site. */
  readonly embed?: string | undefined
  readonly hasPassword: boolean
  readonly ends?: string | undefined
  readonly csv: boolean
  readonly madeBy: string
  readonly problem?: string | undefined
}
export interface LinkSettings {
  /** Null takes it away. */
  readonly password?: string | null
  readonly ends?: string | null
  readonly csv?: boolean
}
/** The public links of a base. All of these throw with the reason if they do not work. */
export interface ViewLinks {
  readonly list: () => Promise<readonly ViewLink[]>
  readonly add: (table: string, view: string, settings: LinkSettings) => Promise<ViewLink>
  readonly change: (link: string, settings: LinkSettings & { readonly newAddress?: boolean }) => Promise<ViewLink>
  readonly remove: (link: string) => Promise<void>
}
/** How a table that is filled from elsewhere is doing. */
export interface SyncState {
  readonly table: string
  readonly kind: 'view' | 'csv'
  readonly keeps: boolean
  readonly updated: string | null
  readonly problem: string | null
  readonly setUpBy?: string | undefined
  /** How often a CSV address is read. */
  readonly minutes?: number | undefined
}
export interface SyncSource {
  readonly view?: { readonly base: string; readonly table: string; readonly view: string }
  readonly csv?: { readonly url: string; readonly match?: string; readonly minutes: number }
  /** Keeps records that are gone there. */
  readonly keeps: boolean
}
type Named = { readonly id: string; readonly name: string }
/** Tables that are filled from elsewhere. All of these throw with the reason if they do not work. */
export interface Syncs {
  readonly list: () => Promise<readonly SyncState[]>
  /** The bases to choose from, and the tables and views of one of them. */
  readonly bases: () => Promise<readonly Named[]>
  readonly tables: (base: string) => Promise<readonly (Named & { readonly views: readonly Named[] })[]>
  /** Gives the ID of the new table. */
  readonly add: (name: string, source: SyncSource) => Promise<string>
  readonly change: (table: string, parts: { readonly keeps?: boolean; readonly minutes?: number }) => Promise<void>
  readonly update: (table: string) => Promise<void>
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
  /** The address of the pages as an app of their own. */
  readonly appAddress?: () => string
  /** The address of a form that other sites can show in a frame. */
  readonly embedAddress?: (form: string) => string
  /** The forms that ask for a password first. Nobody can read a password again. */
  readonly formPasswords?: () => Promise<readonly string[]>
  /** Null takes it away. Throws with the reason if that does not work. */
  readonly setFormPassword?: (form: string, password: string | null) => Promise<void>
  /** What workflows did lately. */
  readonly runs?: () => Promise<readonly Run[]>
  /** Hosts that workflows may send to. */
  readonly sendTo?: readonly string[]
  /** Without it, maps draw only land and borders, which come with the editor. */
  readonly maps?: MapTiles
  /** Whether workflows can send email. */
  readonly canMail?: boolean
  /** Without it, files show by name and none can be added. */
  readonly files?: FileHome
  /** Runs a workflow by hand. Throws with the reason if that does not work. */
  readonly press?: (workflow: string, records: readonly string[]) => Promise<void>
  /** Without it, AI fields can be set up and nothing runs them. */
  readonly ai?: AiHome
  readonly secrets?: () => Promise<Secrets>
  /** A new address for a webhook. It holds a secret, and cannot be read again. */
  readonly makeWebhook?: (workflow: string) => Promise<string>
  /** Keeps a header with a key or password for one host. Null takes it away. */
  readonly setSecret?: (host: string, name: string, value: string | null) => Promise<void>
  /** Watches a record, or stops. Throws with the reason if that does not work. `view().watching` says how it is. */
  readonly watch?: (table: string, record: string, on: boolean) => Promise<void>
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
  readonly links?: ViewLinks
  readonly syncs?: Syncs
  /** Set where somebody without an account looks at one view. `csv` is where to download it, if they may. */
  readonly visits?: { readonly csv: string | undefined }
}
export const useBase = (host: BaseHost): BaseView => useSyncExternalStore(host.subscribe, host.view, host.view)
export const newId = (): string => crypto.randomUUID().replaceAll('-', '')
