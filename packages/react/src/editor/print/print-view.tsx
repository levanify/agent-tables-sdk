import {
  type Base,
  canBeLane,
  isNumeric,
  measured,
  measuredText,
  type Row,
  type Table,
  type View,
} from '@agent-tables/engine'
import type { ComponentType, ReactNode } from 'react'
import type { BaseHost } from '../../host.ts'
import { language, say } from '../../words/say.ts'
import { Calendar } from '../views/calendar.tsx'
import { Card } from '../views/card.tsx'
import { ChartView } from '../views/chart-view.tsx'
import { Gallery } from '../views/gallery.tsx'
import { Gantt } from '../views/gantt.tsx'
import type { ViewProps } from '../views/grid.tsx'
import { lanesOf } from '../views/lanes.ts'
import { List } from '../views/list.tsx'
import type { Look } from '../views/look.ts'
import { MapView } from '../views/map.tsx'
import { Timeline } from '../views/timeline.tsx'
import { countText, fieldsShown, type Paper, withOnly } from './paper.ts'
import { PrintedGrid } from './print-grid.tsx'
import { Printing } from './printing.tsx'

const nothing = () => undefined
/** These look the same on paper, without what only works on a screen. */
const asShown: Readonly<Partial<Record<View['kind'], ComponentType<ViewProps>>>> = {
  calendar: Calendar,
  chart: ChartView,
  gallery: Gallery,
  gantt: Gantt,
  list: List,
  map: MapView,
  timeline: Timeline,
}
interface Viewed {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
}

/** Prints a view the way it is now: its filter, its order, and the time that is on the screen. */
export function PrintView({
  host,
  look,
  close,
  ...shown
}: Viewed & { readonly host: BaseHost; readonly look: Look; readonly close: () => void }): ReactNode {
  const { table, view, rows } = shown,
    isWide = view.kind !== 'gallery' && view.kind !== 'list'
  return (
    <Printing
      title={`${table.name}, ${view.name}`}
      about={countText(rows.length)}
      start={isWide ? 'landscape' : 'portrait'}
      // A chart takes one page, however many records it draws.
      count={view.kind === 'chart' ? 0 : rows.length}
      fields={hasFields(view) ? fieldsShown(table, { ...view, hidden: [] }) : []}
      shown={fieldsShown(table, view)}
      close={close}
    >
      {(paper, picked) => <PrintedView {...shown} host={host} look={look} paper={paper} fields={picked} />}
    </Printing>
  )
}
/** Whether a view shows more of its records than their names. */
const hasFields = ({ kind }: View): boolean =>
  kind !== 'calendar' && kind !== 'gantt' && kind !== 'timeline' && kind !== 'map' && kind !== 'chart'
export function PrintedView({
  host,
  look,
  paper,
  fields,
  ...shown
}: Viewed & {
  readonly host: BaseHost
  readonly look: Look
  readonly paper: Paper
  /** The ones to print, by their IDs. */
  readonly fields: ReadonlySet<string>
}): ReactNode {
  const { table, view } = shown,
    Show = asShown[view.kind],
    seen = { ...shown, view: hasFields(view) ? withOnly(table, view, fields) : view }
  if (view.kind === 'kanban') return <PrintedLanes {...seen} paper={paper} />
  if (Show === undefined) return <PrintedGrid {...seen} paper={paper} />
  return (
    <Show
      {...seen}
      host={host}
      act={() => false}
      mayEdit={false}
      mayArrange={false}
      open={nothing}
      look={look}
      setLook={nothing}
      paper={paper}
    />
  )
}
/** The lanes of a kanban one below the other, because beside each other they would not fit. */
function PrintedLanes({ base, table, view, rows, paper }: Viewed & { readonly paper: Paper }): ReactNode {
  const by = table.fields[view.group ?? ''],
    total = table.fields[view.total ?? '']
  if (by === undefined || !canBeLane(by))
    return <PrintedGrid base={base} table={table} view={view} rows={rows} paper={paper} />
  return lanesOf(base, table, rows, by).map(({ key, name, color, rows: cards }) =>
    cards.length === 0 ? null : (
      <section key={key} className="at-print-lane">
        <h2>
          {key === '' ? (
            say('No {name}', { name: by.name })
          ) : (
            <span className="at-chip" data-color={color ?? 'gray'}>
              {name}
            </span>
          )}{' '}
          <span className="ao-quiet">{cards.length.toLocaleString(language())}</span>{' '}
          {total === undefined || !isNumeric(total) ? null : (
            <span className="ao-quiet">
              {measuredText(
                table,
                { how: 'sum', field: total.id },
                measured(base, table, cards, { how: 'sum', field: total.id }),
              )}
            </span>
          )}
        </h2>
        <div className="at-gallery">
          {cards.map((row) => (
            <Card key={row.id} base={base} table={table} view={view} row={row} mayDrag={false} open={nothing} />
          ))}
        </div>
      </section>
    ),
  )
}
