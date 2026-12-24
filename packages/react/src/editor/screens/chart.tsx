// biome-ignore-all lint/a11y/useKeyWithClickEvents: the arrow keys and Enter of the reader around the bars do the same.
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
  nameOf,
  otherKey,
  type Row,
  rowsOf,
  type Table,
} from '@agent-tables/engine'
import { memo, type ReactNode, useState } from 'react'
import { Plot, Scatter } from './plot.tsx'
import { inWords, Legend, type OpenRows, Reader, readable } from './reader.tsx'
import { type OpenRecord, RecordList } from './record-list.tsx'

const mostBars = 20
interface Shown {
  readonly base: Base
  readonly table: Table
  readonly widget: ChartWidget
  readonly filters: Dashboard['filters']
  readonly open: OpenRows
  readonly openRecord: OpenRecord
}
/** What a widget needs that is no longer there. */
export function missingFrom(table: Table, { kind, by, x, y, measure, compare }: ChartWidget): boolean {
  const needs = [
    ...(kind === 'number' || kind === 'list' || kind === 'scatter' ? [] : [by]),
    ...(kind === 'scatter' ? [x, y] : []),
    ...(kind === 'list' || kind === 'scatter' || measure.how === 'count' ? [] : [measure.field]),
    ...(compare === undefined ? [] : [compare.field]),
  ]
  return needs.some((id) => id === undefined || table.fields[id] === undefined)
}
/** Dragging one chart leaves the others as they are, so they are not worked out again. */
export const Chart = memo(
  function Chart({
    asNumbers,
    ...shown
  }: Shown & { /** Shows the numbers behind the chart. */ readonly asNumbers: boolean }): ReactNode {
    const { base, table, widget, filters, open, openRecord } = shown
    if (missingFrom(table, widget))
      return <p className="ao-empty">A field this needs is gone. Change it, or remove it.</p>
    const rows = rowsOf(base, table, widget, filters),
      field = (id: string | undefined) => (id === undefined ? undefined : table.fields[id])
    if (widget.kind === 'number') return <Figure {...shown} rows={rows} />
    if (widget.kind === 'list' || (widget.kind === 'scatter' && asNumbers))
      return (
        <RecordList
          base={base}
          table={table}
          rows={rows}
          fields={widget.kind === 'list' ? widget.fields : [widget.x ?? '', widget.y ?? '', widget.split ?? '']}
          most={widget.kind === 'list' ? (widget.top ?? 50) : undefined}
          open={openRecord}
        />
      )
    if (widget.kind === 'scatter') {
      const x = field(widget.x),
        y = field(widget.y)
      return x === undefined || y === undefined ? null : (
        <Scatter
          x={x}
          y={y}
          {...dotsOf(base, table, widget, rows)}
          nameOf={({ row }) => nameOf(base, table, row.id)}
          open={(_title, [row]) => row !== undefined && openRecord(table.id, row.id)}
        />
      )
    }
    const data = chartOf(base, table, widget, rows)
    if (widget.kind === 'pivot' || asNumbers)
      return <Numbers data={data} by={field(widget.by)} hasTotal={widget.kind === 'pivot'} open={open} />
    if (data.points.length === 0) return <p className="ao-empty">There is nothing to show yet.</p>
    if (widget.kind === 'bars') return <Bars widget={widget} data={data} open={open} />
    if (widget.kind === 'pie' || widget.kind === 'donut') return <Pie widget={widget} data={data} open={open} />
    return (
      <Plot
        widget={widget}
        data={data}
        by={field(widget.by)}
        of={widget.measure.how === 'count' ? undefined : field(widget.measure.field)}
        open={open}
      />
    )
  },
  (a, b) => a.base === b.base && a.widget === b.widget && a.filters === b.filters && a.asNumbers === b.asNumbers,
)

const share = (part: number): string => `${Math.round(part * 100)}%`
function Figure({ base, table, widget, rows: all, open }: Shown & { readonly rows: readonly Row[] }): ReactNode {
  const { text, rows, target, before } = figureOf(base, table, widget, all, daysOf('today', base.zone)?.from ?? '')
  const { change } = before ?? {}
  return (
    <div className="at-number">
      <button
        type="button"
        className="at-figure"
        // A long number gets smaller letters, so that all of it shows in a narrow box.
        style={{ fontSize: `min(40px, ${Math.round(160 / text.length)}cqi)` }}
        title="Show the records"
        onClick={() => open(widget.title, rows)}
      >
        {text}
      </button>
      {before === undefined ? null : (
        <p>
          <b>
            {change === undefined
              ? `${before.now}.`
              : change === 0
                ? `Same in ${before.now}.`
                : `${change > 0 ? '▲ Up' : '▼ Down'} ${share(Math.abs(change))} in ${before.now}.`}
          </b>{' '}
          <span className="ao-quiet">
            {before.earlier}: {before.text}
          </span>
        </p>
      )}
      {target === undefined ? null : (
        <label className="at-target">
          <progress max={1} value={Math.max(0, Math.min(1, target.share))} />
          <span>
            {share(target.share)} of {target.text}
          </span>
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
  open,
}: {
  readonly data: ChartData
  readonly by: Field | undefined
  readonly hasTotal?: boolean
  readonly open: OpenRows
}): ReactNode {
  if (points.length === 0) return <p className="ao-empty">There is nothing to show yet.</p>
  const line = (point: ChartData['points'][number]) => (
    <tr key={point.key} data-total={point === total}>
      <th scope="row">{point.name}</th>
      {(point.parts.length === 0 ? [point] : [...point.parts, point]).map((mark, at) => {
        const { name, text, rows } = at < point.parts.length ? readable(point, mark) : point
        return (
          <td key={mark.key}>
            {rows.length === 0 ? (
              <span className="ao-quiet">–</span>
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
              <th scope="col">Total</th>
            </tr>
          </thead>
        )}
        <tbody>{points.map(line)}</tbody>
        {!hasTotal || total === undefined ? null : <tfoot>{line(total)}</tfoot>}
      </table>
      {more === 0 ? null : <p className="ao-quiet">and {more} more</p>}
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
  readonly open: OpenRows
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
      <Reader says={inWords('Bars', points, points.length + more)} marks={marks} open={open}>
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
                            onClick={() => mark !== undefined && open(mark.name, mark.rows)}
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
      {more === 0 ? null : <p className="ao-quiet">and {more} more</p>}
    </>
  )
}

const turn = Math.PI * 2
function Pie({
  widget,
  data: { points },
  open,
}: {
  readonly widget: ChartWidget
  readonly data: ChartData
  readonly open: OpenRows
}): ReactNode {
  const parts = points.filter(({ value }) => value > 0),
    total = parts.reduce((sum, { value }) => sum + value, 0)
  if (total === 0) return <p className="ao-empty">There is nothing to show yet.</p>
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
    <Reader says={inWords(widget.kind === 'pie' ? 'Pie' : 'Ring', marks, marks.length)} marks={marks} open={open}>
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
                onClick={() => open(name, rows)}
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
function ring(from: number, to: number, hole: number): string {
  const at = (part: number, radius: number) =>
    `${(Math.sin(part * turn) * radius).toFixed(3)} ${(-Math.cos(part * turn) * radius).toFixed(3)}`
  const large = to - from > 0.5 ? 1 : 0,
    outside = `M${at(from, 50)}A50 50 0 ${large} 1 ${at(to, 50)}`
  return hole === 0 ? `${outside}L0 0Z` : `${outside}L${at(to, hole)}A${hole} ${hole} 0 ${large} 0 ${at(from, hole)}Z`
}
