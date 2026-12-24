import {
  type Base,
  type Cell,
  type Field,
  type Me,
  query,
  type RawEdit,
  type Role,
  type Row,
  type Table,
  type View,
} from '@agent-tables/engine'
import {
  Component,
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react'
import type { IconName } from '../controls/icon.tsx'
import { Press } from '../controls/press.tsx'
import { say } from '../words/say.ts'

/** What every part of an extension gets. New things may come, and nothing here goes away or changes its meaning. */
export interface ExtensionProps {
  /** The base as this person sees it. It is never changed in place. */
  readonly base: Base
  readonly role: Role
  /** Whether this person can write in a field. Somebody who edits may still find some of them locked. */
  readonly mayWrite: (table: Table, field: Field) => boolean
  /** Whether they can change how the base is built: its tables, fields, shared views and screens. */
  readonly mayBuild: boolean
  readonly me: Me
  /** The table and view on the screen, if there is one. */
  readonly table: Table | undefined
  readonly view: View | undefined
  /** The records of that view that pass its filter, in its order. */
  readonly rows: readonly Row[]
  /** The records chosen in the grid, or the one that is open. */
  readonly chosen: readonly Row[]
  /**
   * Makes edits, all or none, as one step that can be undone. `says` is what the history shows.
   * False means that they were refused. The person has then been told why.
   */
  readonly edit: (edits: readonly RawEdit[], says: string) => boolean
  /** Shows a message. */
  readonly say: (message: string) => void
  /** Opens a record. */
  readonly open: (table: string, record: string) => void
}
export interface RecordPanelProps extends ExtensionProps {
  readonly table: Table
  /** The record that is open. */
  readonly row: Row
}
export interface ExtensionViewProps extends ExtensionProps {
  readonly table: Table
  readonly view: View
}
export interface ExtensionWidgetProps extends ExtensionProps {
  readonly title: string
  /** What the person wrote in the widget. An extension can read its settings from it. */
  readonly text: string
}
export interface CellSpot {
  readonly base: Base
  readonly table: Table
  readonly row: Row
  readonly field: Field
  /** Undefined is a blank cell. */
  readonly value: Cell
}
export interface CellAction {
  /** The words on its button. */
  readonly says: string
  /** Whether it is of use for this cell. Always, if left out. */
  readonly fits?: (at: CellSpot) => boolean
  readonly run: (at: CellSpot & Pick<ExtensionProps, 'edit' | 'say' | 'open' | 'role' | 'me'>) => void | Promise<void>
}
/** Something added to the editor. Each part is optional. */
export interface Extension {
  /** Stays the same for ever, because dashboards refer to it. */
  readonly id: string
  readonly name: string
  readonly icon?: IconName
  /** What it does, in one sentence. */
  readonly about?: string
  /** In the panel beside the page. */
  readonly panel?: ComponentType<ExtensionProps>
  /** Below the fields of a record. */
  readonly recordPanel?: ComponentType<RecordPanelProps>
  /** One more way to look at the records of a view. */
  readonly view?: ComponentType<ExtensionViewProps>
  /** On a dashboard. */
  readonly widget?: ComponentType<ExtensionWidgetProps>
  /** A button for the cell that is chosen in a grid. */
  readonly cellAction?: CellAction
}

/** The records chosen in a grid. The grid tells it, so that the editor is not drawn again for every arrow key. */
export class PickedRecords {
  readonly #listeners = new Set<() => void>()
  #now: { readonly view: string; readonly records: readonly string[] } | undefined
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  readonly now = () => this.#now
  pick(view: string, records: readonly string[]): void {
    this.#now = { view, records }
    for (const listener of this.#listeners) listener()
  }
}
interface Here {
  readonly list: readonly Extension[]
  readonly common: Pick<ExtensionProps, 'base' | 'role' | 'mayWrite' | 'mayBuild' | 'me' | 'edit' | 'say' | 'open'>
  /** The table and view on the screen. */
  readonly screen: Pick<ExtensionProps, 'table' | 'view'>
  readonly picked: PickedRecords
  readonly opened: { readonly table: string; readonly record: string } | undefined
}
/** The extensions of the editor around it. Undefined is none. */
export const ExtensionsHere = createContext<Here | undefined>(undefined)

const neverChanges = () => () => undefined
/** What an extension gets: about the table on the screen, or about another one, whose view is not there. */
export function useExtensionProps(about?: Table): ExtensionProps | undefined {
  const here = useContext(ExtensionsHere),
    now = () => here?.picked.now(),
    picked = useSyncExternalStore(here?.picked.subscribe ?? neverChanges, now, now)
  if (here === undefined) return undefined
  const { common, opened, screen } = here,
    table = about ?? screen.table,
    view = table?.id === screen.table?.id ? screen.view : undefined
  const ids =
    picked !== undefined && picked.view === view?.id && picked.records.length > 0
      ? picked.records
      : opened !== undefined && opened.table === table?.id
        ? [opened.record]
        : []
  return {
    ...common,
    table,
    view,
    rows:
      table === undefined || view === undefined
        ? []
        : query(common.base, table, { filter: view.filter, sorts: view.sorts }),
    // Somebody else may have deleted some since.
    chosen: ids.flatMap((id) => table?.records[id] ?? []),
  }
}

/** Keeps what goes wrong in an extension in its own place. */
export class Guard extends Component<
  { readonly name: string; readonly children: ReactNode },
  { readonly isBroken: boolean; readonly problem: string }
> {
  override state = { isBroken: false, problem: '' }
  static getDerivedStateFromError(error: unknown) {
    return { isBroken: true, problem: error instanceof Error ? error.message : '' }
  }
  override render(): ReactNode {
    if (!this.state.isBroken) return this.props.children
    return (
      <div className="at-broken" role="alert">
        <p>{say('“{name}” stopped working. The rest of the page is fine.', { name: this.props.name })}</p>
        {this.state.problem === '' ? null : <p className="ao-quiet">{this.state.problem}</p>}
        <Press says={say('Try again')} look="plain" onPress={() => this.setState({ isBroken: false })} />
      </div>
    )
  }
}

/** The extension that is a widget of a dashboard, or what stands there without it. */
export function ExtensionWidget({
  extension: id,
  title,
  text,
  children,
}: {
  readonly extension: string
  readonly title: string
  readonly text: string
  /** Shows where this extension is missing. */
  readonly children: ReactNode
}): ReactNode {
  const here = useContext(ExtensionsHere),
    props = useExtensionProps(),
    extension = here?.list.find((one) => one.id === id),
    Show = extension?.widget
  if (props === undefined || extension === undefined || Show === undefined) return children
  return (
    <Guard name={extension.name}>
      <Show {...props} title={title} text={text} />
    </Guard>
  )
}
/** What the extensions have to say about the record that is open. */
export function RecordExtensions(about: { readonly table: Table; readonly row: Row }): ReactNode {
  const list = useContext(ExtensionsHere)?.list.filter(({ recordPanel }) => recordPanel !== undefined) ?? []
  return list.length === 0 ? null : <RecordParts {...about} list={list} />
}
function RecordParts({
  list,
  table,
  row,
}: {
  readonly list: readonly Extension[]
  readonly table: Table
  readonly row: Row
}): ReactNode {
  const props = useExtensionProps(table)
  if (props === undefined) return null
  return list.map(({ id, name, recordPanel: Show }) =>
    Show === undefined ? null : (
      <section key={id} className="ao-panel-part" aria-label={name}>
        <h3 className="at-extension-name">{name}</h3>
        <Guard key={row.id} name={name}>
          <Show {...props} table={table} row={row} />
        </Guard>
      </section>
    ),
  )
}
const fitsIn = ({ fits }: CellAction, at: CellSpot): boolean => {
  try {
    return fits?.(at) ?? true
  } catch {
    return false
  }
}
/** The buttons that extensions have for one cell. */
export function CellActions(at: CellSpot): ReactNode {
  const here = useContext(ExtensionsHere),
    [running, setRunning] = useState<string>()
  if (here === undefined) return null
  const run = async (id: string, name: string, action: CellAction) => {
    setRunning(id)
    try {
      await action.run({ ...at, ...here.common })
    } catch (error) {
      here.common.say(
        error instanceof Error
          ? say('“{name}” could not do that: {problem}', { name, problem: error.message })
          : say('“{name}” could not do that', { name }),
      )
    } finally {
      setRunning(undefined)
    }
  }
  return here.list.map(({ id, name, icon, cellAction: action }) =>
    action === undefined || !fitsIn(action, at) ? null : (
      <Press
        key={id}
        says={action.says}
        off={running === id}
        {...(icon === undefined ? {} : { icon })}
        onPress={() => void run(id, name, action)}
      />
    ),
  )
}
/** One more way to look at a view, in the place of the view. */
export function ExtensionView({
  extension: { name, view: Show },
  table,
  view,
}: {
  readonly extension: Extension
  readonly table: Table
  readonly view: View
}): ReactNode {
  const props = useExtensionProps()
  if (props === undefined || Show === undefined) return null
  return (
    <div className="at-scroll">
      <Guard key={view.id} name={name}>
        <Show {...props} table={table} view={view} />
      </Guard>
    </div>
  )
}
