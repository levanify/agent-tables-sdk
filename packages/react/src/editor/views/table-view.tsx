import { atLeast, inOrder, query, type Table, type View, viewKinds, writeCsv } from '@agent-tables/engine'
import { type ComponentType, type ReactNode, useDeferredValue, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Confirm, Dialog } from '../../controls/dialog.tsx'
import type { IconName } from '../../controls/icon.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import { type BaseHost, type BaseView, newId } from '../../host.ts'
import { saveFile } from '../save-file.ts'
import { Calendar } from './calendar.tsx'
import { Gallery } from './gallery.tsx'
import { Grid, type ViewProps } from './grid.tsx'
import { Kanban } from './kanban.tsx'
import { Timeline } from './timeline.tsx'
import { Toolbar } from './toolbar.tsx'

const screens: Readonly<
  Record<View['kind'], { readonly icon: IconName; readonly name: string; readonly Show: ComponentType<ViewProps> }>
> = {
  grid: { icon: 'table', name: 'Grid', Show: Grid },
  kanban: { icon: 'kanban', name: 'Kanban', Show: Kanban },
  calendar: { icon: 'calendar', name: 'Calendar', Show: Calendar },
  timeline: { icon: 'timeline', name: 'Timeline', Show: Timeline },
  gallery: { icon: 'gallery', name: 'Gallery', Show: Gallery },
}
export function TableView({
  host,
  act,
  now: { base, role },
  table,
  viewId,
  pickView,
  open,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly table: Table
  readonly viewId: string | undefined
  readonly pickView: (view: string) => void
  readonly open: (record: string) => void
}): ReactNode {
  const [search, setSearch] = useState(''),
    [dialog, setDialog] = useState<'rename' | 'delete'>()
  const words = useDeferredValue(search)
  const views = inOrder(table.views),
    view = views.find(({ id }) => id === viewId) ?? views[0]
  const rows = view === undefined ? [] : query(base, table, { filter: view.filter, sorts: view.sorts, search: words })
  if (view === undefined) return null
  const mayEdit = atLeast(role, 'editor'),
    { Show } = screens[view.kind]
  const add = (kind: View['kind']) => {
    const id = `v_${newId()}`,
      names = new Set(views.map(({ name }) => name)),
      wanted = screens[kind].name
    let name = wanted
    for (let count = 2; names.has(name); count++) name = `${wanted} ${count}`
    if (act([{ edit: 'addView', id, table: table.id, name, kind }], `Add the view ${name}`)) pickView(id)
  }
  return (
    <>
      <div className="at-views" role="tablist" aria-label="Views">
        {views.map((one) => (
          <Press
            key={one.id}
            icon={screens[one.kind].icon}
            says={one.name}
            on={one === view}
            onPress={() => pickView(one.id)}
          />
        ))}
        {!mayEdit ? null : (
          <>
            <PopupPress icon="more" says={`Menu of ${view.name}`} shown={false}>
              {(close) => (
                <div className="at-menu">
                  <MenuItem
                    icon="settings"
                    says="Rename view"
                    onPress={() => {
                      close()
                      setDialog('rename')
                    }}
                  />
                  <MenuItem
                    icon="bin"
                    says="Delete view"
                    off={views.length === 1}
                    onPress={() => {
                      close()
                      setDialog('delete')
                    }}
                  />
                </div>
              )}
            </PopupPress>
            <PopupPress icon="plus" says="Add view">
              {(close) => (
                <div className="at-menu">
                  {viewKinds.map((kind) => (
                    <MenuItem
                      key={kind}
                      icon={screens[kind].icon}
                      says={screens[kind].name}
                      onPress={() => {
                        close()
                        add(kind)
                      }}
                    />
                  ))}
                </div>
              )}
            </PopupPress>
          </>
        )}
      </div>
      <Toolbar
        act={act}
        table={table}
        view={view}
        search={search}
        setSearch={setSearch}
        exportCsv={() => saveFile(`${table.name}.csv`, 'text/csv', writeCsv(base, table, rows))}
        mayEdit={mayEdit}
      />
      <Show
        key={view.id}
        host={host}
        act={act}
        base={base}
        table={table}
        view={view}
        rows={rows}
        mayEdit={mayEdit}
        open={open}
      />
      {dialog === 'rename' ? (
        <NameDialog
          title="Rename view"
          name={view.name}
          close={() => setDialog(undefined)}
          save={(name) => act([{ edit: 'changeView', table: table.id, view: view.id, name }], 'Rename a view')}
        />
      ) : null}
      {dialog === 'delete' ? (
        <Confirm
          title={`Delete ${view.name}?`}
          says="Only the view goes. The records stay."
          doneSays="Delete view"
          close={() => setDialog(undefined)}
          done={() => act([{ edit: 'deleteView', table: table.id, view: view.id }], 'Delete a view')}
        />
      ) : null}
    </>
  )
}
export function NameDialog({
  title,
  name,
  save,
  close,
}: {
  readonly title: string
  readonly name: string
  readonly save: (name: string) => boolean
  readonly close: () => void
}): ReactNode {
  const [next, setNext] = useState(name)
  return (
    <Dialog
      title={title}
      close={close}
      done={() => {
        if (next.trim() !== '' && (next.trim() === name || save(next.trim()))) close()
      }}
    >
      <label className="ao-field">
        Name
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={next}
          onChange={(event) => setNext(event.currentTarget.value)}
        />
      </label>
    </Dialog>
  )
}
