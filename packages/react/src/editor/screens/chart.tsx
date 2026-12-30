import {
  addsUp,
  type Base,
  type ChartData,
  type ChartWidget,
  chartOf,
  type Dashboard,
  daysOf,
  dotsOf,
  type Field,
  figureOf,
  lineOf,
  nameOf,
  type Only,
  onlyFor,
  otherKey,
  type Row,
  rowsOf,
  type Table,
} from '@agent-tables/engine'
import { memo, type ReactNode, useState } from 'react'
import { say } from '../../words/say.ts'
import { isDay } from '../fields.ts'
import { ring } from './arcs.ts'
import { Combined, Funnel, Gauge, Heatmap, pairOf, Radar, Sankey, Treemap, Waterfall } from './more-charts.tsx'
import { sayPeriod } from './names.ts'
import { Plot, Scatter } from './plot.tsx'
import { inWords, Legend, type OpenRows, Reader, readable } from './reader.tsx'
import { type OpenRecord, RecordList } from './record-list.tsx'

const mostBars = 20
interface Shown {
  readonly base: Base
  readonly table: Table
  readonly widget: ChartWidget
  readonly rows: readonly Row[]
  readonly open: OpenRows | undefined
  readonly openRecord: OpenRecord | undefined
  /** Shows the numbers behind the chart. */
  readonly asNumbers: boolean
}
/** Dragging one chart leaves the others as they are, so they are not worked out again. */
export const Chart = memo(
  function Chart({
    filters,
    only,
    ...rest
  }: Omit<Shown, 'rows'> & {
    readonly filters: Dashboard['filters']
    /** Keeps to what belongs to one record. */
    readonly only: Only | undefined
  }): ReactNode {
    const { base, table, widget } = rest
    return <ChartOf {...rest} rows={onlyFor(base, table, rowsOf(base, table, widget, filters), only)} />
  },
  (a, b) =>
    a.base === b.base &&
    a.widget === b.widget &&
    a.filters === b.filters &&
    a.asNumbers === b.asNumbers &&
    a.only?.record === b.only?.record &&
    a.only?.link === b.only?.link,
)
/** The engine calls what is blank, the rest, periods and the total by English names. */
function named<Item extends { readonly key: string; readonly name: string }>(item: Item): Item {
  const { key, name } = item
  if (key === '') return { ...item, name: say('Blank') }
  if (key === otherKey) return { ...item, name: say('Other') }
  // The key of a period is its first day. A name that somebody wrote stays, also if it is “May 2026”.
  return /^\d{4}-\d\d-\d\d$/.test(key) ? { ...item, name: sayPeriod(name) } : item
}
const inLanguage = (data: ChartData): ChartData => ({
  ...data,
  points: data.points.map((point) => ({ ...named(point), parts: point.parts.map(named) })),
  series: data.series.map(named),
  total: data.total && { ...data.total, name: say('Total'), parts: data.total.parts.map(named) },
})
/** A chart of these records, on a page or as a view. Whoever shows it has looked whether it lost a field. */
export function ChartOf({ asNumbers, ...shown }: Shown): ReactNode {
  const { base, table, widget, rows, open, openRecord } = shown,
    { kind } = widget
  const field = (id: string | undefined) => (id === undefined ? undefined : table.fields[id])
  if (kind === 'number') return <Figure {...shown} />
  if (kind === 'gauge')
    return <Gauge title={widget.title} figure={figureOf(base, table, widget, rows, '')} open={open} />
  if (kind === 'list' || (kind === 'scatter' && asNumbers))
    return (
      <RecordList
        base={base}
        table={table}
        rows={rows}
        fields={kind === 'list' ? widget.fields : [widget.x ?? '', widget.y ?? '', widget.split ?? '']}
        most={kind === 'list' ? (widget.top ?? 50) : undefined}
        open={openRecord}
      />
    )
  if (kind === 'scatter') {
    const x = field(widget.x),
      y = field(widget.y)
    return x === undefined || y === undefined ? null : (
      <Scatter
        x={x}
        y={y}
        {...dotsOf(base, table, widget, rows)}
        // Where records cannot be opened, their names are not there either.
        nameOf={({ row }) =>
          openRecord === undefined
            ? say('Record {number}', { number: String(row.number) })
            : nameOf(base, table, row.id)
        }
        open={
          openRecord === undefined ? undefined : (_title, [row]) => row !== undefined && openRecord(table.id, row.id)
        }
      />
    )
  }
  const by = field(widget.by),
    of = widget.measure.how === 'count' ? undefined : field(widget.measure.field),
    found = inLanguage(chartOf(base, table, widget, rows)),
    data =
      kind === 'combined'
        ? pairOf(table, widget, found, lineOf(base, table, widget.line ?? widget.measure, found.points))
        : found,
    drawn = { table, widget, data, open }
  if (kind === 'pivot' || asNumbers)
    return (
      <Numbers
        data={data}
        by={by}
        hasTotal={kind === 'pivot' || kind === 'waterfall'}
        hasSums={kind !== 'combined'}
        open={open}
      />
    )
  if (data.points.length === 0) return <p className="ao-empty">{say('There is nothing to show yet.')}</p>
  switch (kind) {
    case 'bars':
      return <Bars widget={widget} data={data} open={open} />
    case 'pie':
    case 'donut':
      return <Pie widget={widget} data={data} open={open} />
    case 'radar':
      return <Radar {...drawn} of={of} />
    case 'funnel':
      return <Funnel {...drawn} />
    case 'treemap':
      return <Treemap {...drawn} />
    case 'sankey':
      return <Sankey {...drawn} />
    case 'heatmap':
      return <Heatmap {...drawn} />
    case 'waterfall':
      return <Waterfall {...drawn} of={of} />
    case 'combined':
      return <Combined {...drawn} isTime={by !== undefined && isDay(by)} />
    default:
      return <Plot widget={widget} data={data} by={by} of={of} open={open} />
  }
}

const share = (part: number): string => `${Math.round(part * 100)}%`
function Figure({ base, table, widget, rows: all, open }: Omit<Shown, 'asNumbers'>): ReactNode {
  const { text, rows, target, before } = figureOf(base, table, widget, all, daysOf('today', base.zone)?.from ?? '')
  const { change } = before ?? {}
  // A long number gets smaller letters, so that all of it shows in a narrow box.
  const large = { className: 'at-figure', style: { fontSize: `min(40px, ${Math.round(160 / text.length)}cqi)` } }
  return (
    <div className="at-number">
      {open === undefined ? (
        <span {...large}>{text}</span>
      ) : (
        <button type="button" {...large} title={say('Show the records')} onClick={() => open(widget.title, rows)}>
          {text}
        </button>
      )}
      {before === undefined ? null : (
        <p>
          <b>
            {change === undefined
              ? `${sayPeriod(before.now)}.`
              : change === 0
                ? say('Same in {period}.', { period: sayPeriod(before.now) })
                : change > 0
                  ? say('▲ Up {share} in {period}.', { share: share(change), period: sayPeriod(before.now) })
                  : say('▼ Down {share} in {period}.', { share: share(-change), period: sayPeriod(before.now) })}
          </b>{' '}
          <span className="ao-quiet">
            {sayPeriod(before.earlier)}: {before.text}
          </span>
        </p>
      )}
      {target === undefined ? null : (
        <label className="at-target">
          <progress max={1} value={Math.max(0, Math.min(1, target.share))} />
          <span>{say('{share} of {whole}', { share: share(target.share), whole: target.text })}</span>
        </label>
      )}
    </div>
  )
}

/** The numbers behind a chart, or a pivot table. Each one opens its records. */
export function Numbers({
  data: { points, series, more, total },
  by,
  hasTotal = false,
  hasSums = true,
  open,
}: {
  readonly data: ChartData
  readonly by: Field | undefined
  readonly hasTotal?: boolean
  /** Whether the series of a point add up to it. */
  readonly hasSums?: boolean
  readonly open: OpenRows | undefined
}): ReactNode {
  if (points.length === 0) return <p className="ao-empty">{say('There is nothing to show yet.')}</p>
  const line = (point: ChartData['points'][number]) => (
    <tr key={point.key} data-total={point === total}>
      <th scope="row">{point.name}</th>
      {(point.parts.length === 0 ? [point] : [...point.parts, ...(hasSums ? [point] : [])]).map((mark, at) => {
        const { name, text, rows } = at < point.parts.length ? readable(point, mark) : point
        return (
          <td key={mark.key}>
            {rows.length === 0 ? (
              <span className="ao-quiet">–</span>
            ) : open === undefined ? (
              text
            ) : (
              <button
                type="button"
                className="at-open-rows"
                aria-label={`${name}: ${text}`}
                onClick={() => open(name, rows)}
              >
                {text}
              </button>
            )}
          </td>
        )
      })}
    </tr>
  )
  return (
    <div className="at-numbers">
      <table>
        {series.length === 0 ? null : (
          <thead>
            <tr>
              <th scope="col">{by?.name}</th>
              {series.map(({ key, name }) => (
                <th key={key} scope="col">
                  {name}
                </th>
              ))}
              {hasSums ? <th scope="col">{say('Total')}</th> : null}
            </tr>
          </thead>
        )}
        <tbody>{points.map(line)}</tbody>
        {!hasTotal || total === undefined ? null : <tfoot>{line(total)}</tfoot>}
      </table>
      {more === 0 ? null : <p className="ao-quiet">{say('and {count} more', { count: more })}</p>}
    </div>
  )
}

/** Bars on their side, which leave room for long names. */
function Bars({
  widget,
  data,
  open,
}: {
  readonly widget: ChartWidget
  readonly data: ChartData
  readonly open: OpenRows | undefined
}): ReactNode {
  const [strong, stress] = useState<string>()
  const points = widget.top === undefined ? data.points.slice(0, mostBars) : data.points,
    more = data.points.length - points.length + data.more,
    isSplit = data.series.length > 0,
    isStacked = isSplit && widget.stacked === true && addsUp(widget.measure)
  // One line for each bar. A stack is one bar of several parts.
  const bars = points.map((point) => {
    const parts = isSplit ? point.parts.map((part, at) => ({ ...part, slot: data.series[at]?.slot ?? 1 })) : []
    let up = 0,
      down = 0
    const placed = (isSplit ? parts : [{ ...point, slot: 1 }]).map((part) => {
      const from = !isStacked ? 0 : part.value < 0 ? down : up
      if (part.value < 0) down += part.value
      else up += part.value
      return { ...part, from, to: from + part.value }
    })
    const lines = isStacked
      ? [{ parts: placed, end: up, text: point.text }]
      : placed.map((part) => ({ parts: [part], end: Math.max(0, part.to), text: part.text }))
    return { point, lines }
  })
  const ends = bars.flatMap(({ lines }) => lines.flatMap(({ parts }) => parts.flatMap(({ from, to }) => [from, to]))),
    high = Math.max(0, ...ends),
    low = Math.min(0, ...ends),
    span = high - low || 1
  const marks = bars.flatMap(({ point, lines }) =>
    lines.flatMap(({ parts }) =>
      parts.flatMap((part) =>
        isSplit && part.rows.length === 0
          ? []
          : [{ ...readable(point, isSplit ? part : undefined), id: `${point.key}/${part.key}` }],
      ),
    ),
  )
  return (
    <>
      <Legend series={data.series} strong={strong} stress={stress} />
      <Reader says={inWords(say('Bars'), points, points.length + more)} marks={marks} open={open}>
        {(at, pointTo) => (
          <div className="at-bars" aria-hidden="true">
            {bars.map(({ point, lines }) => (
              <div key={point.key} className="at-bar-row">
                <span className="at-cut" title={point.name}>
                  {point.name}
                </span>
                <span className="at-bar-lines">
                  {lines.map(({ parts, end, text }, line) => (
                    <span key={line} className="at-bar-track" data-thin={isSplit && !isStacked}>
                      {parts.map((part) => {
                        const index = marks.findIndex(({ id }) => id === `${point.key}/${part.key}`),
                          mark = marks[index]
                        return (
                          // biome-ignore lint/a11y/useKeyWithClickEvents: the arrow keys and Enter of the reader around the bars do the same
                          <i
                            key={part.key}
                            className="at-part"
                            data-slot={part.slot}
                            data-at={index === at && index >= 0}
                            data-dim={strong !== undefined && part.key !== strong}
                            style={{
                              left: `${((Math.min(part.from, part.to) - low) / span) * 100}%`,
                              width: `${(Math.abs(part.to - part.from) / span) * 100}%`,
                            }}
                            onPointerEnter={() => mark !== undefined && pointTo(index)}
                            onClick={() => mark !== undefined && open?.(mark.name, mark.rows)}
                          />
                        )
                      })}
                      <span style={{ left: `${((end - low) / span) * 100}%` }}>{text}</span>
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
        )}
      </Reader>
      {more === 0 ? null : <p className="ao-quiet">{say('and {count} more', { count: more })}</p>}
    </>
  )
}

function Pie({
  widget,
  data: { points },
  open,
}: {
  readonly widget: ChartWidget
  readonly data: ChartData
  readonly open: OpenRows | undefined
}): ReactNode {
  const parts = points.filter(({ value }) => value > 0),
    total = parts.reduce((sum, { value }) => sum + value, 0)
  if (total === 0) return <p className="ao-empty">{say('There is nothing to show yet.')}</p>
  // The colour belongs to the name, so a part that is empty today does not shift the others.
  const slices = parts.map((point, at) => {
    const from = parts.slice(0, at).reduce((sum, { value }) => sum + value, 0) / total
    return {
      ...point,
      from,
      to: from + point.value / total,
      slot: point.key === otherKey ? 8 : points.indexOf(point) + 1,
      share: share(point.value / total),
    }
  })
  const marks = slices.map(({ name, text, rows, share }) => ({ name, text: `${text} (${share})`, rows }))
  return (
    <Reader
      says={inWords(widget.kind === 'pie' ? say('Pie') : say('Ring'), marks, marks.length)}
      marks={marks}
      open={open}
    >
      {(at, pointTo) => (
        <div className="at-pie" aria-hidden="true">
          <svg viewBox="-52 -52 104 104">
            {slices.map(({ key, name, from, to, slot, rows }, index) => (
              <path
                key={key}
                className="at-slice"
                data-slot={slot}
                data-at={index === at}
                data-dim={at !== undefined && index !== at}
                d={ring(from, Math.min(to, from + 0.99999), widget.kind === 'pie' ? 0 : 30)}
                onPointerEnter={() => pointTo(index)}
                onClick={() => open?.(name, rows)}
              />
            ))}
          </svg>
          <ul>
            {slices.map(({ key, name, text, slot, share }, index) => (
              <li key={key} data-at={index === at} onPointerEnter={() => pointTo(index)}>
                <i className="at-slice-key" data-slot={slot} />
                <span className="at-cut">{name}</span>
                <span>{text}</span>
                <span className="ao-quiet">{share}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Reader>
  )
}
