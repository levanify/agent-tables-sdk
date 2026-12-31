import {
  type Base,
  canWrite,
  type Dashboard,
  type Field,
  groupedPages,
  inOrder,
  isRefusal,
  type RawEdit,
  type Table,
  tablesFromSheets,
} from '@agent-tables/engine'
import { Effect } from 'effect'
import { Fragment, type ReactNode } from 'react'
import { mayBuildIn } from '../cells/base-now.ts'
import { keepPage } from '../cells/files-input.tsx'
import { type Act, actOn } from '../cells/input.tsx'
import { FileField } from '../controls/choose-files.tsx'
import { Confirm } from '../controls/dialog.tsx'
import { askBeside } from '../controls/hooks/ask-beside.ts'
import { Icon, type IconName } from '../controls/icon.tsx'
import { MenuItem, PopupPress } from '../controls/popup.tsx'
import { IconPress } from '../controls/press.tsx'
import { type Extension, ExtensionsHere } from '../extensions/extension.tsx'
import { ExtensionList } from '../extensions/extension-list.tsx'
import { type BaseHost, type BaseView, newId, useBase } from '../host.ts'
import { useBeside } from '../program.ts'
import { say } from '../words/say.ts'
import { Around } from './around.tsx'
import { Access } from './dialogs/access.tsx'
import { NameDialog } from './dialogs/name-dialog.tsx'
import { AppDialog, PageDialog } from './dialogs/page-dialog.tsx'
import { SyncDialog } from './dialogs/sync.tsx'
import { Trash } from './dialogs/trash.tsx'
import { isOnControl, undoKeys } from './fields.ts'
import { readTableFile, tableFiles } from './read-file.ts'
import { RecordPanel } from './record-panel.tsx'
import { DashboardScreen } from './screens/dashboard.tsx'
import { FormScreen } from './screens/form.tsx'
import { WorkflowScreen } from './screens/workflow.tsx'
import { type Asking, itsAsking, itsOpened, type Kind, type Opened, type Place, useEditor, useTell } from './state.ts'
import { TableView, viewIn } from './views/table-view.tsx'
import { ZoneChoice } from './zone-choice.tsx'

const kinds: Readonly<Record<Kind, { readonly icon: IconName; readonly name: () => string }>> = {
  table: { icon: 'table', name: () => say('Tables') },
  dashboard: { icon: 'chart', name: () => say('Pages') },
  form: { icon: 'form', name: () => say('Forms') },
  workflow: { icon: 'play', name: () => say('Workflows') },
}

/** The whole editor of a base: tables with their views, pages, forms and workflows. */
export const BaseEditor = ({
  host,
  start,
  extensions = [],
}: {
  readonly host: BaseHost
  /** A record to open at once. */
  readonly start?: Opened | undefined
  /** What an app adds to the editor. */
  readonly extensions?: readonly Extension[]
}): ReactNode => (
  <Around host={host} start={start}>
    <Editor host={host} extensions={extensions} />
  </Around>
)
function Editor({
  host,
  extensions,
}: {
  readonly host: BaseHost
  readonly extensions: readonly Extension[]
}): ReactNode {
  const now = useBase(host),
    act = actOn(host)
  const tell = useTell(),
    beside = useBeside(),
    // Each on its own, so that the editor is not drawn again for every arrow key in a grid.
    chosen = useEditor(({ chosen }) => chosen),
    views = useEditor(({ views }) => views),
    opened = useEditor(itsOpened),
    asking = useEditor(itsAsking),
    isListOpen = useEditor(({ isListOpen }) => isListOpen),
    ask = (what: Asking) => tell({ is: 'ask', what }),
    answered = () => tell({ is: 'answered' }),
    open = (table: string, record: string) => tell({ is: 'open', record: { table, record } })
  const { base, role, limited } = now,
    mayBuild = mayBuildIn(now),
    tables = inOrder(base.tables),
    [first] = tables
  const lists = {
    table: tables,
    dashboard: groupedPages(inOrder(base.dashboards)).flatMap(({ pages }) => pages),
    form: inOrder(base.forms),
    workflow: inOrder(base.workflows),
  }
  const has = (place: Place | undefined) => place !== undefined && lists[place.kind].some(({ id }) => id === place.id)
  const place = has(chosen) ? chosen : first === undefined ? undefined : { kind: 'table' as const, id: first.id }

  const move = (to: Place) => tell({ is: 'go', to })
  // The names of new tables, pages, forms and workflows are data that everybody reads, so they stay English.
  const freeName = (kind: Kind, wanted: string): string => {
    const names = new Set(lists[kind].map(({ name }) => name.toLowerCase()))
    let name = wanted
    for (let count = 2; names.has(name.toLowerCase()); count++) name = `${wanted} ${count}`
    return name
  }
  const add = (kind: Kind, of?: string) => {
    const id = `${{ table: 't', dashboard: 'd', form: 'm', workflow: 'w' }[kind]}_${newId()}`,
      about = of === undefined ? '' : (base.tables[of]?.name ?? '')
    const edits: Readonly<Record<Kind, RawEdit>> = {
      table: { edit: 'addTable', id, name: freeName('table', 'New table') },
      dashboard: { edit: 'addDashboard', id, name: freeName('dashboard', 'Page') },
      form: { edit: 'addForm', id, table: of, name: freeName('form', `${about} form`) },
      workflow: { edit: 'addWorkflow', id, table: of, name: freeName('workflow', `${about} workflow`), on: false },
    }
    if (act([edits[kind]], `Add a ${kind === 'dashboard' ? 'page' : kind}`)) tell({ is: 'made', place: { kind, id } })
  }
  /** One table for a text file, and one for each sheet of a spreadsheet. */
  const importFile = (file: File) =>
    Effect.promise(() => readTableFile(file)).pipe(
      Effect.andThen((read) =>
        Effect.sync(() => {
          const now = host.view().base,
            made = isRefusal(read) ? read : tablesFromSheets(now, read.sheets, () => `t_${newId()}`, read.isTyped)
          if (isRefusal(made)) host.say(made.message)
          else if (act(made.edits, `Import ${file.name}`.slice(0, 300)))
            tell({ is: 'made', place: { kind: 'table', id: made.tables[0] ?? '' } })
        }),
      ),
    )
  const table = place?.kind === 'table' ? base.tables[place.id] : undefined
  const withPanel = extensions.filter(({ panel }) => panel !== undefined)
  const here = {
    list: extensions,
    common: {
      base,
      role,
      mayWrite: (table: Table, field: Field) => canWrite(base, table, field, role),
      mayBuild,
      me: now.me,
      edit: act,
      say: host.say,
      open,
    },
    screen: { table, view: table === undefined ? undefined : viewIn(table, now.me.id, views[table.id]) },
  }
  const editor = (
    <div className="ao at-editor" onDragOver={keepPage} onKeyDown={undoKeys(host)}>
      <nav className="at-side" aria-label={say('Parts of the base')}>
        <div className="ao-row">
          <span />
          <IconPress icon="undo" says={say('Undo')} off={!now.canUndo} onPress={() => void host.undo()} />
          <IconPress icon="redo" says={say('Redo')} off={!now.canRedo} onPress={() => void host.redo()} />
          {!mayBuild ? null : (
            <PopupPress icon="settings" says={say('Settings of this base')} shown={false}>
              {(close) => (
                <div className="at-menu">
                  <ZoneChoice
                    value={base.zone ?? 'UTC'}
                    change={(zone) => act([{ edit: 'setTimeZone', zone }], 'Change the time zone')}
                  />
                  <span className="ao-quiet">
                    {say('For "today" in filters and formulas, and when records were made.')}
                  </span>
                  <MenuItem
                    icon="play"
                    says={say('The app of this base')}
                    onPress={() => {
                      close()
                      ask({ does: 'set up app' })
                    }}
                  />
                </div>
              )}
            </PopupPress>
          )}
          {!mayBuild || host.trash === undefined || host.bringBack === undefined ? null : (
            <IconPress icon="bin" says={say('Trash')} onPress={() => ask({ does: 'trash' })} />
          )}
          {withPanel.length === 0 ? null : (
            <IconPress
              icon="extension"
              says={say('Extensions')}
              on={isListOpen}
              onPress={() => tell({ is: 'show extensions', on: !isListOpen })}
            />
          )}
        </div>
        {(Object.keys(kinds) as Kind[]).map((kind) => (
          <section key={kind}>
            <header className="ao-row">
              <h2>{kinds[kind].name()}</h2>
              {!mayBuild ? null : kind === 'table' ? (
                <PopupPress icon="plus" says={say('Add a table')} shown={false}>
                  {(close) => (
                    <div className="at-menu">
                      <MenuItem
                        icon="table"
                        says={say('Empty table')}
                        onPress={() => {
                          close()
                          add('table')
                        }}
                      />
                      <button
                        type="button"
                        className="ao-press at-menu-item"
                        onClick={(event) => askBeside(event.currentTarget)}
                      >
                        <Icon name="upload" />
                        {say('From a CSV or Excel file')}
                      </button>
                      <FileField
                        says={say('CSV or Excel file')}
                        accept={tableFiles}
                        onFiles={([file]) => {
                          close()
                          if (file !== undefined) beside(importFile(file))
                        }}
                      />
                      {host.syncs === undefined ? null : (
                        <MenuItem
                          icon="link"
                          says={say('Add a table from elsewhere')}
                          onPress={() => {
                            close()
                            ask({ does: 'sync' })
                          }}
                        />
                      )}
                    </div>
                  )}
                </PopupPress>
              ) : kind === 'dashboard' ? (
                <IconPress icon="plus" says={say('Add a page')} onPress={() => add('dashboard')} />
              ) : tables.length === 0 ? null : (
                <PopupPress
                  icon="plus"
                  says={kind === 'form' ? say('Add a form') : say('Add a workflow')}
                  shown={false}
                >
                  {(close) => (
                    <div className="at-menu">
                      <span className="ao-quiet">{say('For which table?')}</span>
                      {tables.map(({ id, name }) => (
                        <MenuItem
                          key={id}
                          icon="table"
                          says={name}
                          onPress={() => {
                            close()
                            add(kind, id)
                          }}
                        />
                      ))}
                    </div>
                  )}
                </PopupPress>
              )}
            </header>
            {lists[kind].map(({ id, name }, at) => (
              <Fragment key={id}>
                {kind === 'dashboard' ? <GroupName pages={lists.dashboard} at={at} /> : null}
                <div
                  className="at-side-item"
                  data-on={place?.kind === kind && place.id === id}
                  onDoubleClick={(event) => {
                    if (mayBuild && !isOnControl(event.target)) ask({ kind, id, does: 'rename' })
                  }}
                >
                  <button
                    type="button"
                    className="ao-press at-menu-item"
                    aria-current={place?.kind === kind && place.id === id ? 'page' : undefined}
                    onClick={() => move({ kind, id })}
                  >
                    <Icon name={(kind === 'dashboard' ? base.dashboards[id]?.icon : undefined) ?? kinds[kind].icon} />
                    <span className="at-cut">{name}</span>
                  </button>
                  {!mayBuild ? null : (
                    <PopupPress icon="more" says={say('Menu of {name}', { name })} shown={false}>
                      {(close) => (
                        <div className="at-menu">
                          <MenuItem
                            icon="settings"
                            says={say('Rename')}
                            onPress={() => {
                              close()
                              ask({ kind, id, does: 'rename' })
                            }}
                          />
                          {kind !== 'dashboard' ? null : (
                            <MenuItem
                              icon="star"
                              says={say('Icon, group and who it is for')}
                              onPress={() => {
                                close()
                                ask({ does: 'set up page', page: id })
                              }}
                            />
                          )}
                          {kind !== 'table'
                            ? null
                            : [true, false].map((records) => (
                                <MenuItem
                                  key={String(records)}
                                  icon="duplicate"
                                  says={records ? say('Duplicate') : say('Duplicate without records')}
                                  onPress={() => {
                                    close()
                                    const copy = `t_${newId()}`
                                    if (
                                      act(
                                        [{ edit: 'duplicateTable', table: id, id: copy, records }],
                                        `Duplicate ${name}`,
                                      )
                                    )
                                      move({ kind, id: copy })
                                  }}
                                />
                              ))}
                          {kind !== 'table' || role !== 'owner' ? null : (
                            <MenuItem
                              icon="lock"
                              says={say('Who can see this table')}
                              onPress={() => {
                                close()
                                ask({ kind, id, does: 'access' })
                              }}
                            />
                          )}
                          <MenuItem
                            icon="bin"
                            says={say('Delete')}
                            onPress={() => {
                              close()
                              ask({ kind, id, does: 'delete' })
                            }}
                          />
                        </div>
                      )}
                    </PopupPress>
                  )}
                </div>
              </Fragment>
            ))}
          </section>
        ))}
      </nav>
      <main className="at-main">
        {place === undefined ? (
          <div className="at-welcome">
            <h2>{limited ? say('Nothing here is open to you yet') : say('This base is empty')}</h2>
            <p>
              {limited
                ? say('An owner of this base can say who sees its tables.')
                : say('Start with a table, or import a CSV or Excel file with the + beside Tables.')}
            </p>
            {mayBuild ? (
              <button type="button" className="ao-press" data-look="main" onClick={() => add('table')}>
                {say('Add a table')}
              </button>
            ) : null}
          </div>
        ) : table !== undefined ? (
          <TableView key={table.id} host={host} act={act} now={now} table={table} />
        ) : place.kind === 'dashboard' ? (
          <Known item={base.dashboards[place.id]}>
            {(item) => (
              <DashboardScreen
                key={item.id}
                host={host}
                act={act}
                now={now}
                dashboard={item}
                open={open}
                goTo={(id) => move({ kind: 'dashboard', id })}
              />
            )}
          </Known>
        ) : place.kind === 'form' ? (
          <Known item={base.forms[place.id]}>
            {(item) => <FormScreen key={item.id} host={host} act={act} now={now} form={item} />}
          </Known>
        ) : (
          <Known item={base.workflows[place.id]}>
            {(item) => <WorkflowScreen key={item.id} host={host} act={act} now={now} workflow={item} />}
          </Known>
        )}
      </main>
      {opened === undefined ? null : <RecordPanel host={host} act={act} view={now} opened={opened} />}
      {!isListOpen || withPanel.length === 0 ? null : (
        <ExtensionList list={withPanel} close={() => tell({ is: 'show extensions', on: false })} />
      )}
      {asking === undefined ? null : <Box asking={asking} host={host} act={act} now={now} close={answered} />}
    </div>
  )
  return <ExtensionsHere value={extensions.length === 0 ? undefined : here}>{editor}</ExtensionsHere>
}
const capital = (kind: Kind) => `${kind[0]?.toUpperCase()}${kind.slice(1)}`
/** The box that is open over the page. What it is about may be gone, and then nothing shows. */
function Box({
  asking,
  host,
  act,
  now: { base, title },
  close,
}: {
  readonly asking: Asking
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly close: () => void
}): ReactNode {
  const tell = useTell()
  switch (asking.does) {
    case 'trash':
      return host.trash === undefined || host.bringBack === undefined ? null : (
        <Trash load={host.trash} bringBack={host.bringBack} close={close} />
      )
    case 'set up app':
      return <AppDialog act={act} base={base} title={title} address={host.appAddress?.()} close={close} />
    case 'set up page':
      return (
        <Known item={base.dashboards[asking.page]}>
          {(page) => <PageDialog act={act} base={base} page={page} close={close} />}
        </Known>
      )
    case 'sync':
      return host.syncs === undefined ? null : (
        <SyncDialog
          syncs={host.syncs}
          sendTo={host.sendTo ?? []}
          close={close}
          added={(id) => tell({ is: 'made', place: { kind: 'table', id } })}
        />
      )
    case 'access':
      return <Known item={base.tables[asking.id]}>{(table) => <Access act={act} table={table} close={close} />}</Known>
    case 'rename': {
      const { kind, id } = asking
      return (
        <Known item={itemIn(base, asking)}>
          {({ name }) => (
            <NameDialog
              title={say('Rename {name}', { name })}
              name={name}
              close={close}
              save={(name) =>
                act(
                  [{ edit: `change${capital(kind)}`, [kind]: id, name }],
                  kind === 'dashboard' ? 'Rename a page' : `Rename a ${kind}`,
                )
              }
            />
          )}
        </Known>
      )
    }
    case 'delete': {
      const { kind, id } = asking
      return (
        <Known item={itemIn(base, asking)}>
          {({ name }) => (
            <Confirm
              title={say('Delete {name}?', { name })}
              says={
                kind === 'table'
                  ? say('Its records, views, forms and workflows go too, and so do links to it. You can undo this.')
                  : say('You can undo this.')
              }
              doneSays={say('Delete')}
              close={close}
              done={() => act([{ edit: `delete${capital(kind)}`, [kind]: id }], `Delete ${name}`)}
            />
          )}
        </Known>
      )
    }
  }
}
const itemIn = (base: Base, { kind, id }: Place): { readonly name: string } | undefined =>
  ({ table: base.tables, dashboard: base.dashboards, form: base.forms, workflow: base.workflows })[kind][id]
/** The name of a group, above the first of its pages. */
function GroupName({ pages, at }: { readonly pages: readonly Dashboard[]; readonly at: number }): ReactNode {
  const group = pages[at]?.group
  return group === undefined || group === pages[at - 1]?.group ? null : <h3 className="at-side-group">{group}</h3>
}
function Known<Item>({
  item,
  children,
}: {
  readonly item: Item | undefined
  readonly children: (item: Item) => ReactNode
}): ReactNode {
  return item === undefined ? null : children(item)
}
