import { atLeast, inOrder, isRefusal, type RawEdit, tableFromCsv } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { actOn } from '../cells/input.tsx'
import { FileField } from '../controls/choose-files.tsx'
import { Confirm } from '../controls/dialog.tsx'
import { askBeside } from '../controls/hooks/ask-beside.ts'
import { Icon, type IconName } from '../controls/icon.tsx'
import { MenuItem, PopupPress } from '../controls/popup.tsx'
import { IconPress } from '../controls/press.tsx'
import { type BaseHost, newId, useBase } from '../host.ts'
import { isOnControl } from './fields.ts'
import { type Opened, RecordPanel } from './record-panel.tsx'
import { DashboardScreen } from './screens/dashboard.tsx'
import { FormScreen } from './screens/form.tsx'
import { WorkflowScreen } from './screens/workflow.tsx'
import { NameDialog, TableView } from './views/table-view.tsx'

type Kind = 'table' | 'dashboard' | 'form' | 'workflow'
interface Place {
  readonly kind: Kind
  readonly id: string
}
const kinds: Readonly<Record<Kind, { readonly icon: IconName; readonly name: string }>> = {
  table: { icon: 'table', name: 'Tables' },
  dashboard: { icon: 'chart', name: 'Dashboards' },
  form: { icon: 'form', name: 'Forms' },
  workflow: { icon: 'play', name: 'Workflows' },
}

/** The whole editor of a base: tables with their views, dashboards, forms and workflows. */
export function BaseEditor({ host }: { readonly host: BaseHost }): ReactNode {
  const now = useBase(host),
    act = actOn(host)
  const [chosen, go] = useState<Place>(),
    [views, setViews] = useState<Readonly<Record<string, string>>>({}),
    [opened, open] = useState<Opened>(),
    [dialog, setDialog] = useState<Place & { readonly does: 'rename' | 'delete' }>()
  const { base, role } = now,
    mayEdit = atLeast(role, 'editor'),
    tables = inOrder(base.tables),
    [first] = tables
  const lists = {
    table: tables,
    dashboard: inOrder(base.dashboards),
    form: inOrder(base.forms),
    workflow: inOrder(base.workflows),
  }
  const has = (place: Place | undefined) => place !== undefined && lists[place.kind].some(({ id }) => id === place.id)
  const place = has(chosen) ? chosen : first === undefined ? undefined : { kind: 'table' as const, id: first.id }

  const move = (next: Place) => {
    go(next)
    if (next.kind !== 'table' || next.id !== opened?.table) open(undefined)
  }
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
      dashboard: { edit: 'addDashboard', id, name: freeName('dashboard', 'Dashboard') },
      form: { edit: 'addForm', id, table: of, name: freeName('form', `${about} form`) },
      workflow: { edit: 'addWorkflow', id, table: of, name: freeName('workflow', `${about} workflow`), on: false },
    }
    if (act([edits[kind]], `Add a ${kind}`)) go({ kind, id })
  }
  const importCsv = async (file: File) => {
    const id = `t_${newId()}`,
      name = freeName(
        'table',
        file.name
          .replace(/\.\w+$/, '')
          .trim()
          .slice(0, 190) || 'Imported',
      ),
      edits = tableFromCsv(name, id, await file.text())
    if (isRefusal(edits)) host.say(edits.message)
    else if (act(edits, `Import ${name}`)) go({ kind: 'table', id })
  }
  const table = place?.kind === 'table' ? base.tables[place.id] : undefined
  const renaming = dialog?.does === 'rename' ? lists[dialog.kind].find(({ id }) => id === dialog.id) : undefined,
    deleting = dialog?.does === 'delete' ? lists[dialog.kind].find(({ id }) => id === dialog.id) : undefined
  const capital = (kind: Kind) => `${kind[0]?.toUpperCase()}${kind.slice(1)}`
  return (
    <div
      className="ao at-editor"
      onKeyDown={(event) => {
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
        // A box that is being typed in has its own undo.
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
        event.preventDefault()
        void (event.shiftKey ? host.redo() : host.undo())
      }}
    >
      <nav className="at-side" aria-label="Parts of the base">
        <div className="ao-row">
          <span />
          <IconPress icon="undo" says="Undo" off={!now.canUndo} onPress={() => void host.undo()} />
          <IconPress icon="redo" says="Redo" off={!now.canRedo} onPress={() => void host.redo()} />
        </div>
        {(Object.keys(kinds) as Kind[]).map((kind) => (
          <section key={kind}>
            <header className="ao-row">
              <h2>{kinds[kind].name}</h2>
              {!mayEdit ? null : kind === 'table' ? (
                <PopupPress icon="plus" says="Add a table" shown={false}>
                  {(close) => (
                    <div className="at-menu">
                      <MenuItem
                        icon="table"
                        says="Empty table"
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
                        From a CSV file
                      </button>
                      <FileField
                        says="CSV file"
                        accept=".csv,.tsv,text/csv"
                        onFiles={([file]) => {
                          close()
                          if (file !== undefined) void importCsv(file)
                        }}
                      />
                    </div>
                  )}
                </PopupPress>
              ) : kind === 'dashboard' ? (
                <IconPress icon="plus" says="Add a dashboard" onPress={() => add('dashboard')} />
              ) : tables.length === 0 ? null : (
                <PopupPress icon="plus" says={`Add a ${kind}`} shown={false}>
                  {(close) => (
                    <div className="at-menu">
                      <span className="ao-quiet">For which table?</span>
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
            {lists[kind].map(({ id, name }) => (
              <div
                key={id}
                className="at-side-item"
                data-on={place?.kind === kind && place.id === id}
                onDoubleClick={(event) => {
                  if (mayEdit && !isOnControl(event.target)) setDialog({ kind, id, does: 'rename' })
                }}
              >
                <button
                  type="button"
                  className="ao-press at-menu-item"
                  aria-current={place?.kind === kind && place.id === id ? 'page' : undefined}
                  onClick={() => move({ kind, id })}
                >
                  <Icon name={kinds[kind].icon} />
                  <span className="at-cut">{name}</span>
                </button>
                {!mayEdit ? null : (
                  <PopupPress icon="more" says={`Menu of ${name}`} shown={false}>
                    {(close) => (
                      <div className="at-menu">
                        <MenuItem
                          icon="settings"
                          says="Rename"
                          onPress={() => {
                            close()
                            setDialog({ kind, id, does: 'rename' })
                          }}
                        />
                        <MenuItem
                          icon="bin"
                          says="Delete"
                          onPress={() => {
                            close()
                            setDialog({ kind, id, does: 'delete' })
                          }}
                        />
                      </div>
                    )}
                  </PopupPress>
                )}
              </div>
            ))}
          </section>
        ))}
      </nav>
      <main className="at-main">
        {place === undefined ? (
          <div className="at-welcome">
            <h2>This base is empty</h2>
            <p>Start with a table, or import a CSV file with the + beside Tables.</p>
            {mayEdit ? (
              <button type="button" className="ao-press" data-look="main" onClick={() => add('table')}>
                Add a table
              </button>
            ) : null}
          </div>
        ) : table !== undefined ? (
          <TableView
            key={table.id}
            host={host}
            act={act}
            now={now}
            table={table}
            viewId={views[table.id]}
            pickView={(view) => setViews({ ...views, [table.id]: view })}
            open={(record) => open({ table: table.id, record })}
          />
        ) : place.kind === 'dashboard' ? (
          <Known item={base.dashboards[place.id]}>
            {(item) => <DashboardScreen key={item.id} act={act} now={now} dashboard={item} />}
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
      {opened === undefined ? null : (
        <RecordPanel
          key={opened.record}
          host={host}
          act={act}
          view={now}
          opened={opened}
          open={open}
          close={() => open(undefined)}
        />
      )}
      {renaming === undefined || dialog === undefined ? null : (
        <NameDialog
          title={`Rename ${renaming.name}`}
          name={renaming.name}
          close={() => setDialog(undefined)}
          save={(name) =>
            act([{ edit: `change${capital(dialog.kind)}`, [dialog.kind]: dialog.id, name }], `Rename a ${dialog.kind}`)
          }
        />
      )}
      {deleting === undefined || dialog === undefined ? null : (
        <Confirm
          title={`Delete ${deleting.name}?`}
          says={
            dialog.kind === 'table'
              ? 'Its records, views, forms and workflows go too, and so do links to it. You can undo this.'
              : 'You can undo this.'
          }
          doneSays="Delete"
          close={() => setDialog(undefined)}
          done={() =>
            act([{ edit: `delete${capital(dialog.kind)}`, [dialog.kind]: dialog.id }], `Delete ${deleting.name}`)
          }
        />
      )}
    </div>
  )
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
