import {
  type Base,
  type Choice,
  type Dashboard,
  inOrder,
  isChart,
  lostIn,
  nudged,
  type Only,
  type Place,
  type Placed,
  placesOf,
  type Reviewed,
  type Row,
  reviewed,
  reviewedName,
  reviewFor,
  rulesIn,
  tableOf,
  type Widget,
  withPlace,
} from '@agent-tables/engine'
import { type CSSProperties, type PointerEvent, type ReactNode, useContext, useState } from 'react'
import { mayBuildIn } from '../../cells/base-now.ts'
import { Markdown } from '../../cells/rich.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import { ExtensionsHere, ExtensionWidget } from '../../extensions/extension.tsx'
import { language, say } from '../../words/say.ts'
import { Rules } from '../dialogs/rules.tsx'
import { Printing } from '../print/printing.tsx'
import { Chart } from './chart.tsx'
import { kindNames } from './names.ts'
import { ButtonShow, FormShow, HeaderShow, type OnPage } from './page-widgets.tsx'
import type { OpenRows } from './reader.tsx'
import { RecordList, RecordsDialog } from './record-list.tsx'
import { ReviewShow } from './review.tsx'
import { WidgetDialog } from './widget-dialog.tsx'
import { type Draft, draftOf, type FinishedWidget, finished } from './widget-draft.ts'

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

/** A page: widgets on a grid. Editors also build it here, except in the app. */
export function DashboardScreen({
  host,
  act,
  now: view,
  dashboard,
  open,
  goTo,
  isApp = false,
}: Omit<OnPage, 'page' | 'openRecord'> & {
  readonly dashboard: Dashboard
  readonly open: OnPage['openRecord']
  readonly isApp?: boolean
}): ReactNode {
  const { base } = view
  const [choices, setChoices] = useState<Readonly<Record<string, Choice>>>({}),
    [editing, edit] = useState<Draft>(),
    [asNumbers, showNumbers] = useState<readonly string[]>([]),
    [drag, setDrag] = useState<Drag>(),
    [own, filterForMe] = useState<Dashboard['filters']>(),
    [shown, show] = useState<{ readonly title: string; readonly table: string; readonly rows: readonly Row[] }>(),
    [told, tell] = useState(''),
    [isPrinting, setPrinting] = useState(false)
  const extensions = useContext(ExtensionsHere)?.list.filter(({ widget }) => widget !== undefined) ?? [],
    mayBuild = !isApp && mayBuildIn(view),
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
      'Arrange a page',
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
    const name = widgetSaid(widget)
    return (
      <button
        type="button"
        className="at-handle"
        data-way={way}
        title={way === 'move' ? say('Drag to move') : say('Drag to resize')}
        aria-label={
          way === 'move'
            ? say('Move {name} with the arrow keys', { name })
            : say('Resize {name} with the arrow keys', { name })
        }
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
            tell(
              way === 'move'
                ? say('{name}: column {column}, row {row}', { name, column: place.x + 1, row: place.y + 1 })
                : say('{name}: {width} columns wide, {height} rows high', {
                    name,
                    width: place.w,
                    height: place.h,
                  }),
            )
        }}
      />
    )
  }
  const menu = (widget: Widget) => (
    <PopupPress icon="more" says={say('Menu of {name}', { name: widgetSaid(widget) })} shown={false}>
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
                says={isNumbers ? say('Show the chart') : say('Show the numbers')}
                onPress={run(() =>
                  showNumbers(isNumbers ? asNumbers.filter((id) => id !== widget.id) : [...asNumbers, widget.id]),
                )}
              />
            )}
            {!mayBuild ? null : (
              <>
                <MenuItem
                  icon="settings"
                  says={say('Change')}
                  onPress={run(() => edit(draftOf(base, dashboard, widget)))}
                />
                <MenuItem
                  icon="duplicate"
                  says={say('Duplicate')}
                  onPress={run(() => {
                    const { id: _id, place: _place, ...copy } = draftOf(base, dashboard, widget)
                    save([...widgets, finished(copy, base.tables[tableOf(widget)])], 'Duplicate a part of a page')
                  })}
                />
                <MenuItem
                  icon="bin"
                  says={say('Remove')}
                  onPress={run(() =>
                    save(
                      widgets.filter((one) => one !== widget),
                      'Remove a part of a page',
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
  const seen = reviewed(base, { ...dashboard, ...(filters === undefined ? {} : { filters }) }, choices),
    onPage: OnPage = { host, act, now: view, page: dashboard, openRecord: open, goTo }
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
        print={widgets.some(isOnPaper) ? () => setPrinting(true) : undefined}
        save={
          mayBuild
            ? () => {
                const next = filters?.filter((one) => base.tables[one.table] !== undefined) ?? []
                if (act([{ edit: 'changeDashboard', dashboard: dashboard.id, filters: next }], 'Filter a page'))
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
            const review = reviewFor(dashboard, widget),
              name = widget.kind === 'header' || widget.kind === 'button' ? undefined : widget.title,
              hasMenu = mayBuild || hasChart(widget)
            return (
              <section
                key={id}
                className="at-widget"
                data-kind={widget.kind}
                data-dragged={drag?.id === id}
                aria-label={widget.title || widgetSaid(widget)}
                style={styleOf(place)}
              >
                {name === undefined && !hasMenu ? null : (
                  <header>
                    {mayBuild ? handle(widget, 'move') : null}
                    {name === undefined ? <span className="ao-spread" /> : <h3 className="at-cut">{name}</h3>}
                    {review === undefined ? null : (
                      <span className="ao-quiet at-cut">
                        {reviewedName(base, review, seen.get(review.id)) ?? say('No record chosen')}
                      </span>
                    )}
                    {hasMenu ? menu(widget) : null}
                  </header>
                )}
                <div className="at-widget-body">
                  <WidgetShow
                    {...onPage}
                    widget={widget}
                    mayBuild={mayBuild}
                    filters={filters}
                    seen={seen}
                    choose={(choice) => setChoices({ ...choices, [id]: choice })}
                    asNumbers={asNumbers.includes(id)}
                    openRows={(title, rows) => show({ title, table: tableOf(widget), rows })}
                  />
                </div>
                {mayBuild ? handle(widget, 'size') : null}
              </section>
            )
          })}
        </div>
        {!mayBuild ? null : (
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
            <b>{say('Add a chart, records to go through, a button, a form or text')}</b>
          </button>
        )}
        {!mayBuild || extensions.length === 0 ? null : (
          <div className="at-after">
            {extensions.map(({ id, name, icon }) => (
              <Press
                key={id}
                icon={icon ?? 'extension'}
                says={say('Add {name}', { name })}
                look="plain"
                onPress={() =>
                  save(
                    [...widgets, { title: name, kind: 'text', text: '', extension: id, wide: false }],
                    `Add ${name} to a page`,
                  )
                }
              />
            ))}
          </div>
        )}
        <p className="at-unseen" role="status">
          {told}
        </p>
      </div>
      {!isPrinting ? null : (
        <Printing
          title={dashboard.name}
          about={new Date().toLocaleDateString(language(), { dateStyle: 'long' })}
          start="landscape"
          close={() => setPrinting(false)}
        >
          {() => <PrintedPage {...onPage} filters={filters} seen={seen} asNumbers={asNumbers} />}
        </Printing>
      )}
      {editing === undefined ? null : (
        <WidgetDialog
          base={base}
          page={dashboard}
          start={editing}
          close={() => edit(undefined)}
          save={(next) =>
            save(
              next.id === undefined ? [...widgets, next] : widgets.map((one) => (one.id === next.id ? next : one)),
              next.id === undefined ? 'Add a part to a page' : 'Change a part of a page',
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
/** Charts that also show as a table of numbers. */
const hasChart = (widget: Widget): boolean =>
  isChart(widget) && !['number', 'gauge', 'list', 'pivot'].includes(widget.kind)
/** How buttons and messages call a widget. */
const widgetSaid = ({ title, kind }: Widget): string => title || kindNames()[kind]

/** What a widget shows, or what it lost. */
function WidgetShow({
  widget,
  mayBuild,
  filters,
  seen,
  choose,
  asNumbers,
  openRows,
  ...onPage
}: OnPage & {
  readonly widget: Widget
  readonly mayBuild: boolean
  readonly filters: Dashboard['filters']
  readonly seen: ReadonlyMap<string, Reviewed>
  readonly choose: (choice: Choice) => void
  readonly asNumbers: boolean
  readonly openRows: OpenRows
}): ReactNode {
  const { base } = onPage.now,
    lost = lostIn(base, onPage.page, widget)
  if (lost !== undefined)
    return (
      <p className="ao-empty">
        {lost}
        {mayBuild ? ` ${say('Change it, or remove it.')}` : ''}
      </p>
    )
  if (widget.kind === 'text') {
    const { extension, title, text } = widget
    return extension === undefined ? (
      <Markdown text={text} />
    ) : (
      <ExtensionWidget key={extension} extension={extension} title={title} text={text}>
        <Markdown text={text || say('This needs the extension “{extension}”, which is not here.', { extension })} />
      </ExtensionWidget>
    )
  }
  if (widget.kind === 'header') return <HeaderShow {...widget} />
  if (widget.kind === 'review') {
    const own = seen.get(widget.id)
    return own === undefined ? null : <ReviewShow {...onPage} widget={widget} seen={own} choose={choose} />
  }
  const review = reviewFor(onPage.page, widget),
    only: Only | undefined =
      review === undefined ? undefined : { link: widget.follows?.link, record: seen.get(review.id)?.row?.id }
  // What a button said was about the record before.
  if (widget.kind === 'button') return <ButtonShow key={only?.record} {...onPage} widget={widget} only={only} />
  if (widget.kind === 'form') return <FormShow {...onPage} widget={widget} only={only} />
  const table = base.tables[widget.table]
  return table === undefined ? null : (
    <Chart
      base={base}
      table={table}
      widget={widget}
      filters={filters}
      only={only}
      asNumbers={asNumbers}
      open={openRows}
      openRecord={onPage.openRecord}
    />
  )
}

const nothing = () => undefined
/** Nobody can press a button or fill in a form on paper. */
const isOnPaper = ({ kind }: Widget): boolean => kind !== 'button' && kind !== 'form'
/** A page as it is now, for paper. A review shows its list there. What is left moves up into the free room. */
export function PrintedPage({
  filters,
  seen,
  asNumbers,
  ...onPage
}: OnPage & {
  readonly filters: Dashboard['filters']
  readonly seen: ReadonlyMap<string, Reviewed>
  readonly asNumbers: readonly string[]
}): ReactNode {
  const { base } = onPage.now,
    widgets = onPage.page.widgets.filter(isOnPaper).map((widget) => {
      // As high as its list, which is lower than a record with its fields.
      const high = 2 + Math.ceil((seen.get(widget.id)?.rows.length ?? 0) / 2)
      return widget.kind !== 'review' || widget.place === undefined
        ? widget
        : { ...widget, place: { ...widget.place, h: Math.min(widget.place.h, high) } }
    }),
    known = new Map(widgets.map((widget) => [widget.id, widget]))
  return (
    <div className="at-dashboard">
      {placesOf(widgets).map(({ id, place }) => {
        const widget = known.get(id),
          rows = seen.get(id)?.rows,
          table = widget?.kind === 'review' ? base.tables[widget.table] : undefined
        if (widget === undefined) return null
        const review = reviewFor(onPage.page, widget)
        return (
          <section key={id} className="at-widget" data-kind={widget.kind} style={styleOf(place)}>
            {widget.kind === 'header' ? null : (
              <header>
                <h3>{widget.title}</h3>
                {review === undefined ? null : (
                  <span className="ao-quiet">
                    {reviewedName(base, review, seen.get(review.id)) ?? say('No record chosen')}
                  </span>
                )}
              </header>
            )}
            <div className="at-widget-body">
              {widget.kind === 'review' && table !== undefined && rows !== undefined ? (
                <RecordList
                  base={base}
                  table={table}
                  rows={rows}
                  fields={widget.fields.map(({ field }) => field)}
                  open={nothing}
                />
              ) : (
                <WidgetShow
                  {...onPage}
                  openRecord={nothing}
                  widget={widget}
                  mayBuild={false}
                  filters={filters}
                  seen={seen}
                  choose={nothing}
                  asNumbers={asNumbers.includes(id)}
                  openRows={nothing}
                />
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}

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
  const used = new Set(
      dashboard.widgets.map((widget) => ('table' in widget && widget.kind !== 'form' ? widget.table : '')),
    ),
    tables = inOrder(base.tables).filter(({ id }) => used.has(id)),
    count = filters.reduce((sum, { filter }) => sum + rulesIn(filter).length, 0)
  if (tables.length === 0 && print === undefined) return null
  return (
    <div className="at-tools">
      {tables.length === 0 ? null : (
        <PopupPress
          icon="filter"
          says={count === 0 ? say('Filter') : say('Filter ({count})', { count })}
          on={count > 0}
          wide
        >
          {() => (
            <div className="at-wide-filters">
              {tables.map((table) => (
                <section key={table.id} className="ao-field" aria-label={say('Filter {name}', { name: table.name })}>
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
      {print === undefined ? null : <Press icon="print" says={say('Print')} onPress={print} />}
      {!isOwn ? null : (
        <>
          <span className="ao-quiet">{say('Only you see this filter.')}</span>
          {save === undefined ? null : <Press says={say('Save for everyone')} look="plain" onPress={save} />}
          <Press says={say('Take it back')} onPress={() => change(undefined)} />
        </>
      )}
    </div>
  )
}
