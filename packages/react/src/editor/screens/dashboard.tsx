import {
  type Base,
  type Dashboard,
  inOrder,
  nudged,
  type Place,
  type Placed,
  placesOf,
  type Row,
  rulesIn,
  type Widget,
  withPlace,
} from '@agent-tables/engine'
import { type CSSProperties, type PointerEvent, type ReactNode, useContext, useState } from 'react'
import { mayBuildIn } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Markdown } from '../../cells/rich.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import { ExtensionsHere, ExtensionWidget } from '../../extensions/extension.tsx'
import type { BaseView } from '../../host.ts'
import { Rules } from '../dialogs/rules.tsx'
import { Printing } from '../print/printing.tsx'
import { Chart } from './chart.tsx'
import { type OpenRecord, RecordsDialog } from './record-list.tsx'
import { type Draft, draftOf, type FinishedWidget, WidgetDialog } from './widget-dialog.tsx'

type Way = 'move' | 'size'
interface Drag {
  readonly id: string
  readonly way: Way
  readonly from: { readonly x: number; readonly y: number }
  /** Pixels for one column and one row. */
  readonly unit: { readonly x: number; readonly y: number }
  readonly start: Place
  readonly place: Place
}
const gap = 14
const rowHeight = 52
const styleOf = ({ x, y, w, h }: Place) =>
  ({ '--x': x + 1, '--y': y + 1, '--w': w, '--h': h }) as unknown as CSSProperties
/** What an arrow key does to a place. */
const steps: Readonly<Record<string, readonly [across: number, down: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

export function DashboardScreen({
  act,
  now: { base, role, limited },
  dashboard,
  open,
}: {
  readonly act: Act
  readonly now: BaseView
  readonly dashboard: Dashboard
  readonly open: OpenRecord
}): ReactNode {
  const [editing, edit] = useState<Draft>(),
    [asNumbers, showNumbers] = useState<readonly string[]>([]),
    [drag, setDrag] = useState<Drag>(),
    [own, filterForMe] = useState<Dashboard['filters']>(),
    [shown, show] = useState<{ readonly title: string; readonly table: string; readonly rows: readonly Row[] }>(),
    [said, say] = useState(''),
    [isPrinting, setPrinting] = useState(false)
  const extensions = useContext(ExtensionsHere)?.list.filter(({ widget }) => widget !== undefined) ?? [],
    mayEdit = mayBuildIn({ role, limited }),
    { widgets } = dashboard,
    filters = own ?? dashboard.filters,
    [table] = inOrder(base.tables)
  const placed = placesOf(widgets),
    now = drag === undefined ? placed : withPlace(placed, drag.id, drag.place),
    placeOf = new Map(now.map(({ id, place }) => [id, place]))
  const save = (next: readonly (Widget | FinishedWidget)[], says: string) =>
    act([{ edit: 'changeDashboard', dashboard: dashboard.id, widgets: next }], says)
  /** Every widget gets its place, so that none of them moves when another one goes. */
  const settle = (next: readonly Placed[]) => {
    const places = new Map(next.map(({ id, place }) => [id, place]))
    save(
      widgets.map((widget) => {
        const place = places.get(widget.id)
        return place === undefined ? widget : { ...widget, place }
      }),
      'Arrange a dashboard',
    )
  }
  const grab = (id: string, way: Way) => (event: PointerEvent<HTMLElement>) => {
    const grid = event.currentTarget.closest('.at-dashboard'),
      start = placeOf.get(id)
    if (grid === null || start === undefined || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    // The grid has the same room on both sides as between its columns.
    const unit = { x: (grid.clientWidth - gap) / 12, y: rowHeight + gap }
    setDrag({ id, way, from: { x: event.clientX, y: event.clientY }, unit, start, place: start })
  }
  const pull = (event: PointerEvent<HTMLElement>) => {
    if (drag === undefined) return
    const { way, from, unit, start } = drag,
      across = Math.round((event.clientX - from.x) / unit.x),
      down = Math.round((event.clientY - from.y) / unit.y)
    const place =
      way === 'move'
        ? { ...start, x: Math.max(0, start.x + across), y: Math.max(0, start.y + down) }
        : { ...start, w: Math.max(2, Math.min(12 - start.x, start.w + across)), h: Math.max(2, start.h + down) }
    if (Object.entries(place).some(([side, value]) => drag.place[side as keyof Place] !== value))
      setDrag({ ...drag, place })
  }
  const drop = () => {
    if (drag !== undefined && drag.place !== drag.start) settle(now)
    setDrag(undefined)
  }
  const handle = (widget: Widget, way: Way) => {
    const name = widget.title || 'the text'
    return (
      <button
        type="button"
        className="at-handle"
        data-way={way}
        title={way === 'move' ? 'Drag to move' : 'Drag to resize'}
        aria-label={way === 'move' ? `Move ${name} with the arrow keys` : `Resize ${name} with the arrow keys`}
        onPointerDown={grab(widget.id, way)}
        onPointerMove={pull}
        onPointerUp={drop}
        onPointerCancel={() => setDrag(undefined)}
        onKeyDown={(event) => {
          const step = steps[event.key]
          if (event.key === 'Escape') setDrag(undefined)
          if (step === undefined) return
          event.preventDefault()
          const [across, down] = step,
            next = nudged(placed, widget.id, way === 'move' ? { x: across, y: down } : { w: across, h: down }),
            place = next.find(({ id }) => id === widget.id)?.place
          if (next !== placed) settle(next)
          if (place !== undefined)
            say(
              way === 'move'
                ? `${name}: column ${place.x + 1}, row ${place.y + 1}`
                : `${name}: ${place.w} columns wide, ${place.h} rows high`,
            )
        }}
      />
    )
  }
  const menu = (widget: Widget) => (
    <PopupPress icon="more" says={`Menu of ${widget.title || 'the text'}`} shown={false}>
      {(close) => {
        const run = (work: () => void) => () => {
          close()
          work()
        }
        const isNumbers = asNumbers.includes(widget.id)
        return (
          <div className="at-menu">
            {!hasChart(widget) ? null : (
              <MenuItem
                icon={isNumbers ? 'chart' : 'table'}
                says={isNumbers ? 'Show the chart' : 'Show the numbers'}
                onPress={run(() =>
                  showNumbers(isNumbers ? asNumbers.filter((id) => id !== widget.id) : [...asNumbers, widget.id]),
                )}
              />
            )}
            {!mayEdit ? null : (
              <>
                <MenuItem icon="settings" says="Change" onPress={run(() => edit(draftOf(base, widget)))} />
                <MenuItem
                  icon="duplicate"
                  says="Duplicate"
                  onPress={run(() => {
                    const { id: _id, place: _place, ...copy } = widget
                    save([...widgets, copy as FinishedWidget], 'Duplicate a chart')
                  })}
                />
                <MenuItem
                  icon="bin"
                  says="Remove"
                  onPress={run(() =>
                    save(
                      widgets.filter((one) => one !== widget),
                      'Remove a chart',
                    ),
                  )}
                />
              </>
            )}
          </div>
        )
      }}
    </PopupPress>
  )
  const known = new Map(widgets.map((widget) => [widget.id, widget])),
    of = shown === undefined ? undefined : base.tables[shown.table]
  return (
    <>
      <FilterBar
        base={base}
        dashboard={dashboard}
        filters={filters}
        isOwn={own !== undefined}
        change={filterForMe}
        print={widgets.length === 0 ? undefined : () => setPrinting(true)}
        save={
          mayEdit
            ? () => {
                const next = filters?.filter((one) => base.tables[one.table] !== undefined) ?? []
                if (act([{ edit: 'changeDashboard', dashboard: dashboard.id, filters: next }], 'Filter a dashboard'))
                  filterForMe(undefined)
              }
            : undefined
        }
      />
      <div className="at-scroll at-dashboard-box">
        <div className="at-dashboard" data-moving={drag !== undefined}>
          {/* In the order they are read, which stays the same while one is dragged. */}
          {placed.map(({ id }) => {
            const widget = known.get(id),
              place = placeOf.get(id)
            if (widget === undefined || place === undefined) return null
            return (
              <section
                key={id}
                className="at-widget"
                data-kind={widget.kind}
                data-dragged={drag?.id === id}
                aria-label={widget.title || 'Text'}
                style={styleOf(place)}
              >
                <header>
                  {mayEdit ? handle(widget, 'move') : null}
                  <h3 className="at-cut">{widget.title}</h3>
                  {widget.kind === 'text' && !mayEdit ? null : menu(widget)}
                </header>
                <WidgetBody
                  base={base}
                  widget={widget}
                  filters={filters}
                  asNumbers={asNumbers.includes(id)}
                  open={(title, table, rows) => show({ title, table, rows })}
                  openRecord={open}
                />
                {mayEdit ? handle(widget, 'size') : null}
              </section>
            )
          })}
        </div>
        {!mayEdit ? null : (
          <button
            type="button"
            className="ao-drop-files at-new-widget"
            onClick={() =>
              edit(
                table === undefined
                  ? { title: '', kind: 'text', measure: { how: 'count' } }
                  : { title: table.name, kind: 'number', table: table.id, measure: { how: 'count' } },
              )
            }
          >
            <b>Add a number, chart, list or text</b>
          </button>
        )}
        {!mayEdit || extensions.length === 0 ? null : (
          <div className="at-after">
            {extensions.map(({ id, name, icon }) => (
              <Press
                key={id}
                icon={icon ?? 'extension'}
                says={`Add ${name}`}
                look="plain"
                onPress={() =>
                  save(
                    [...widgets, { title: name, kind: 'text', text: '', extension: id, wide: false }],
                    `Add ${name} to a dashboard`,
                  )
                }
              />
            ))}
          </div>
        )}
        <p className="at-unseen" role="status">
          {said}
        </p>
      </div>
      {!isPrinting ? null : (
        <Printing
          title={dashboard.name}
          about={new Date().toLocaleDateString(undefined, { dateStyle: 'long' })}
          start="landscape"
          close={() => setPrinting(false)}
        >
          {() => (
            <div className="at-dashboard">
              {placed.map(({ id, place }) => {
                const widget = known.get(id)
                return widget === undefined ? null : (
                  <section key={id} className="at-widget" data-kind={widget.kind} style={styleOf(place)}>
                    <header>
                      <h3>{widget.title}</h3>
                    </header>
                    <WidgetBody
                      base={base}
                      widget={widget}
                      filters={filters}
                      asNumbers={asNumbers.includes(id)}
                      open={nothing}
                      openRecord={nothing}
                    />
                  </section>
                )
              })}
            </div>
          )}
        </Printing>
      )}
      {editing === undefined ? null : (
        <WidgetDialog
          base={base}
          start={editing}
          close={() => edit(undefined)}
          save={(next) =>
            save(
              next.id === undefined ? [...widgets, next] : widgets.map((one) => (one.id === next.id ? next : one)),
              next.id === undefined ? 'Add a chart' : 'Change a chart',
            )
          }
        />
      )}
      {shown === undefined || of === undefined ? null : (
        <RecordsDialog {...shown} base={base} table={of} open={open} close={() => show(undefined)} />
      )}
    </>
  )
}
const nothing = () => undefined
function WidgetBody({
  base,
  widget,
  open,
  ...shown
}: {
  readonly base: Base
  readonly widget: Widget
  readonly filters: Dashboard['filters']
  readonly asNumbers: boolean
  readonly open: (title: string, table: string, rows: readonly Row[]) => void
  readonly openRecord: OpenRecord
}): ReactNode {
  const table = widget.kind === 'text' ? undefined : base.tables[widget.table]
  return (
    <div className="at-widget-body">
      {widget.kind === 'text' ? (
        widget.extension === undefined ? (
          <Markdown text={widget.text} />
        ) : (
          <ExtensionWidget key={widget.extension} extension={widget.extension} title={widget.title} text={widget.text}>
            <Markdown text={widget.text || `This needs the extension “${widget.extension}”, which is not here.`} />
          </ExtensionWidget>
        )
      ) : table === undefined ? (
        <p className="ao-empty">The table of this chart is gone.</p>
      ) : (
        <Chart
          {...shown}
          base={base}
          table={table}
          widget={widget}
          open={(title, rows) => open(title, table.id, rows)}
        />
      )}
    </div>
  )
}
const hasChart = ({ kind }: Widget): boolean =>
  kind !== 'number' && kind !== 'text' && kind !== 'list' && kind !== 'pivot'

/** Filters for all charts of a table. They hold for the person alone until an editor saves them. */
function FilterBar({
  base,
  dashboard,
  filters = [],
  isOwn,
  change,
  save,
  print,
}: {
  readonly base: Base
  readonly dashboard: Dashboard
  readonly filters: Dashboard['filters']
  readonly isOwn: boolean
  readonly change: (filters: Dashboard['filters']) => void
  readonly save: (() => void) | undefined
  readonly print: (() => void) | undefined
}): ReactNode {
  const used = new Set(dashboard.widgets.flatMap((widget) => (widget.kind === 'text' ? [] : [widget.table]))),
    tables = inOrder(base.tables).filter(({ id }) => used.has(id)),
    count = filters.reduce((sum, { filter }) => sum + rulesIn(filter).length, 0)
  if (tables.length === 0 && print === undefined) return null
  return (
    <div className="at-tools">
      {tables.length === 0 ? null : (
        <PopupPress icon="filter" says={count === 0 ? 'Filter' : `Filter (${count})`} on={count > 0} wide>
          {() => (
            <div className="at-wide-filters">
              {tables.map((table) => (
                <section key={table.id} className="ao-field" aria-label={`Filter ${table.name}`}>
                  {table.name}
                  <Rules
                    base={base}
                    table={table}
                    filter={filters.find((one) => one.table === table.id)?.filter}
                    change={(filter) =>
                      change([...filters.filter((one) => one.table !== table.id), { table: table.id, filter }])
                    }
                  />
                </section>
              ))}
            </div>
          )}
        </PopupPress>
      )}
      {print === undefined ? null : <Press icon="print" says="Print" onPress={print} />}
      {!isOwn ? null : (
        <>
          <span className="ao-quiet">Only you see this filter.</span>
          {save === undefined ? null : <Press says="Save for everyone" look="plain" onPress={save} />}
          <Press says="Take it back" onPress={() => change(undefined)} />
        </>
      )}
    </div>
  )
}
