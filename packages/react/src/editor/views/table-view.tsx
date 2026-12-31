import { atLeast, fieldsOf, inOrder, query, type Table, type View, viewKinds, wordsIn } from '@agent-tables/engine'
import { type ComponentType, type ReactNode, useContext, useDeferredValue, useRef, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Confirm } from '../../controls/dialog.tsx'
import { Icon, type IconName } from '../../controls/icon.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import { ExtensionsHere, ExtensionView } from '../../extensions/extension.tsx'
import { type BaseHost, type BaseView, newId } from '../../host.ts'
import { say } from '../../words/say.ts'
import { ExchangeMenu } from '../dialogs/exchange-menu.tsx'
import { LinksDialog } from '../dialogs/links-dialog.tsx'
import { NameDialog } from '../dialogs/name-dialog.tsx'
import { SyncBar } from '../dialogs/sync.tsx'
import { changeView } from '../fields.ts'
import { useEditor, useTell } from '../state.ts'
import { Calendar } from './calendar.tsx'
import { ChartView } from './chart-view.tsx'
import { foundIn } from './find.ts'
import { Gallery } from './gallery.tsx'
import { Gantt } from './gantt.tsx'
import { Grid, type ViewProps } from './grid.tsx'
import { Kanban } from './kanban.tsx'
import { List } from './list.tsx'
import type { Look } from './look.ts'
import { MapView } from './map.tsx'
import { RecordTools } from './record-tools.tsx'
import { Timeline } from './timeline.tsx'
import { Toolbar } from './toolbar.tsx'

const screens: Readonly<
  Record<
    View['kind'],
    { readonly icon: IconName; readonly name: () => string; readonly Show: ComponentType<ViewProps> }
  >
> = {
  grid: { icon: 'table', name: () => say('Grid'), Show: Grid },
  kanban: { icon: 'kanban', name: () => say('Kanban'), Show: Kanban },
  calendar: { icon: 'calendar', name: () => say('Calendar'), Show: Calendar },
  timeline: { icon: 'timeline', name: () => say('Timeline'), Show: Timeline },
  gallery: { icon: 'gallery', name: () => say('Gallery'), Show: Gallery },
  gantt: { icon: 'gantt', name: () => say('Gantt'), Show: Gantt },
  list: { icon: 'bullets', name: () => say('List'), Show: List },
  chart: { icon: 'chart', name: () => say('Chart'), Show: ChartView },
  map: { icon: 'map', name: () => say('Map'), Show: MapView },
}
/** The views of a table that a person sees. The ones of others stay out. */
export const viewsOf = (table: Table, me: string): readonly View[] =>
  inOrder(table.views).filter(({ owner }) => owner === undefined || owner === me)
/** The one that shows: the one that was picked, or the first. */
export const viewIn = (table: Table, me: string, picked: string | undefined): View | undefined => {
  const views = viewsOf(table, me)
  return views.find(({ id }) => id === picked) ?? views[0]
}
export function TableView({
  host,
  act,
  now: { base, role, limited, title, me },
  table,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly table: Table
}): ReactNode {
  const [search, setSearch] = useState(''),
    [hides, setHides] = useState(true),
    [dialog, setDialog] = useState<'rename' | 'delete' | 'links'>(),
    /** An extension that shows the records instead of the view. */
    [extended, extend] = useState<string>(),
    [looks, setLooks] = useState<Readonly<Record<string, Look>>>({})
  const tell = useTell(),
    pickView = (id: string) => tell({ is: 'pick view', table: table.id, view: id }),
    viewId = useEditor(({ views }) => views[table.id])
  const words = useDeferredValue(search),
    step = useRef<(way: 1 | -1) => void>(null)
  const views = viewsOf(table, me.id),
    view = viewIn(table, me.id, viewId)
  const isGrid = view?.kind === 'grid'
  const rows =
    view === undefined
      ? []
      : query(base, table, { filter: view.filter, sorts: view.sorts, search: hides || !isGrid ? words : '' })
  const sought = wordsIn(words),
    // Found here, so that scrolling the grid does not look for them again.
    found = foundIn(base, table, rows, isGrid ? fieldsOf(table) : [], sought)
  const extensions = useContext(ExtensionsHere)?.list.filter((one) => one.view !== undefined) ?? [],
    extension = extensions.find(({ id }) => id === extended)
  if (view === undefined) return null
  const isOnlyShared = view.owner === undefined && views.filter(({ owner }) => owner === undefined).length === 1
  const look = looks[view.id] ?? {},
    mayEdit = atLeast(role, 'editor'),
    // Who does not see everything has personal views, and leaves the shared ones as they are.
    mayArrange = mayEdit && (!limited || view.owner === me.id),
    { Show } = screens[view.kind]
  const open = (record: string, of = table.id) => {
    const among = rows.map(({ id }) => id)
    // A record of another table is shown among all of its own.
    const others = of === table.id ? { among: among.includes(record) ? among : [...among, record] } : {}
    tell({ is: 'open', record: { table: of, record, ...others } })
  }
  const add = (kind: View['kind']) => {
    const id = `v_${newId()}`,
      names = new Set(views.map(({ name }) => name)),
      // Everybody reads the name of a view, so it starts in English.
      wanted = `${kind.slice(0, 1).toUpperCase()}${kind.slice(1)}`
    let name = wanted
    for (let count = 2; names.has(name); count++) name = `${wanted} ${count}`
    if (
      act(
        [{ edit: 'addView', id, table: table.id, name, kind, ...(limited ? { personal: true } : {}) }],
        `Add the view ${name}`,
      )
    )
      pickView(id)
  }
  return (
    <>
      <div className="at-views" role="tablist" aria-label={say('Views')}>
        {views.map((one) => (
          <Press
            key={one.id}
            icon={screens[one.kind].icon}
            says={one.owner === undefined ? one.name : say('{name} (only you)', { name: one.name })}
            on={one === view && extension === undefined}
            onPress={() => {
              extend(undefined)
              pickView(one.id)
            }}
          />
        ))}
        {extensions.map(({ id, name, icon }) => (
          <Press key={id} icon={icon ?? 'extension'} says={name} on={extension?.id === id} onPress={() => extend(id)} />
        ))}
        {!mayEdit ? null : (
          <>
            {!mayArrange ? null : (
              <PopupPress icon="more" says={say('Menu of {name}', { name: view.name })} shown={false}>
                {(close) => (
                  <div className="at-menu">
                    <MenuItem
                      icon="settings"
                      says={say('Rename view')}
                      off={view.locked === true}
                      onPress={() => {
                        close()
                        setDialog('rename')
                      }}
                    />
                    <MenuItem
                      icon="duplicate"
                      says={say('Duplicate view')}
                      onPress={() => {
                        close()
                        const id = `v_${newId()}`
                        if (
                          act([{ edit: 'duplicateView', id, table: table.id, view: view.id }], `Duplicate ${view.name}`)
                        )
                          pickView(id)
                      }}
                    />
                    <MenuItem
                      icon={view.locked === true ? 'unlock' : 'lock'}
                      says={view.locked === true ? say('Unlock view') : say('Lock view')}
                      onPress={() => {
                        close()
                        act(
                          [changeView(table, view, { locked: view.locked !== true })],
                          view.locked === true ? 'Unlock a view' : 'Lock a view',
                        )
                      }}
                    />
                    {limited ? null : (
                      <MenuItem
                        icon="settings"
                        says={view.owner === undefined ? say('Make it only mine') : say('Share it with everyone')}
                        off={view.locked === true || isOnlyShared}
                        onPress={() => {
                          close()
                          act(
                            [changeView(table, view, { personal: view.owner === undefined })],
                            'Change whose view it is',
                          )
                        }}
                      />
                    )}
                    {host.links === undefined || view.owner !== undefined ? null : (
                      <MenuItem
                        icon="link"
                        says={say('Links for people without an account')}
                        onPress={() => {
                          close()
                          setDialog('links')
                        }}
                      />
                    )}
                    <MenuItem
                      icon="bin"
                      says={say('Delete view')}
                      off={isOnlyShared || view.locked === true}
                      onPress={() => {
                        close()
                        setDialog('delete')
                      }}
                    />
                  </div>
                )}
              </PopupPress>
            )}
            <PopupPress icon="plus" says={limited ? say('Add a view only for you') : say('Add view')}>
              {(close) => (
                <div className="at-menu">
                  {viewKinds.map((kind) => (
                    <MenuItem
                      key={kind}
                      icon={screens[kind].icon}
                      says={screens[kind].name()}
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
      {table.source === undefined || host.syncs === undefined ? null : (
        <SyncBar act={act} syncs={host.syncs} table={table} mayEdit={mayEdit && !limited} />
      )}
      <Toolbar
        act={act}
        base={base}
        table={table}
        view={view}
        search={search}
        setSearch={setSearch}
        findNext={isGrid ? (way) => step.current?.(way) : undefined}
        exchange={
          host.visits === undefined ? (
            <ExchangeMenu
              host={host}
              act={act}
              base={base}
              title={title}
              table={table}
              view={view}
              rows={rows}
              look={look}
              mayEdit={mayEdit}
            />
          ) : host.visits.csv === undefined ? null : (
            <a className="ao-press" href={host.visits.csv} download={`${view.name}.csv`}>
              <Icon name="download" />
              {say('Download CSV')}
            </a>
          )
        }
        mayEdit={mayArrange}
        more={mayEdit ? <RecordTools act={act} base={base} table={table} view={view} rows={rows} open={open} /> : null}
      />
      {extension !== undefined ? (
        <ExtensionView extension={extension} table={table} view={view} />
      ) : (
        <Show
          key={view.id}
          host={host}
          act={act}
          base={base}
          table={table}
          view={view}
          rows={rows}
          mayEdit={mayEdit}
          mayArrange={mayArrange}
          open={open}
          look={look}
          setLook={(next) => setLooks({ ...looks, [view.id]: next })}
          find={{ words: sought, found, hides, setHides, step }}
        />
      )}
      {dialog === 'rename' ? (
        <NameDialog
          title={say('Rename view')}
          name={view.name}
          close={() => setDialog(undefined)}
          save={(name) => act([{ edit: 'changeView', table: table.id, view: view.id, name }], 'Rename a view')}
        />
      ) : null}
      {dialog === 'links' && host.links !== undefined ? (
        <LinksDialog links={host.links} table={table} view={view} close={() => setDialog(undefined)} />
      ) : null}
      {dialog === 'delete' ? (
        <Confirm
          title={say('Delete {name}?', { name: view.name })}
          says={say('Only the view goes. The records stay.')}
          doneSays={say('Delete view')}
          close={() => setDialog(undefined)}
          done={() => act([{ edit: 'deleteView', table: table.id, view: view.id }], 'Delete a view')}
        />
      ) : null}
    </>
  )
}
