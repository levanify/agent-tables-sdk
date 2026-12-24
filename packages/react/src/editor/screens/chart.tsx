import {
  type Base,
  cell,
  type Field,
  type Group,
  groups,
  measured,
  measuredText,
  query,
  type Row,
  type Table,
  type Widget,
} from '@agent-tables/engine'
import { type PointerEvent, type ReactNode, useState } from 'react'
import { isDay } from '../fields.ts'

export interface Point {
  readonly key: string
  readonly name: string
  readonly value: number
  readonly text: string
}
const mostBars = 20
const mostSlices = 7
/** What a widget shows, as rows of a name and a value. */
export function pointsOf(
  base: Base,
  table: Table,
  widget: Widget,
): { readonly rows: readonly Row[]; readonly points: readonly Point[] } {
  const rows = query(base, table, { filter: widget.filter }),
    by = widget.by === undefined ? undefined : table.fields[widget.by]
  if (by === undefined) return { rows, points: [] }
  const point = ({ key, name, rows }: Group): Point => {
    const value = measured(base, table, rows, widget.measure)
    return { key, name: name || 'Blank', value: Number(value), text: measuredText(table, widget.measure, value) }
  }
  const all = groups(base, table, rows, by)
  if (widget.kind === 'line') return { rows, points: all.filter(({ key }) => key !== '').map(point) }
  // Options keep the order people gave them. Anything else goes from large to small.
  const hasOrder = by.kind === 'choice' || by.kind === 'choices' || isDay(by)
  const points = all.map(point),
    sorted = hasOrder ? points : [...points].sort((a, b) => b.value - a.value)
  if (widget.kind !== 'pie' || sorted.length <= mostSlices + 1) return { rows, points: sorted }
  const kept = sorted.slice(0, mostSlices),
    keys = new Set(kept.map(({ key }) => key)),
    rest = all.filter(({ key }) => !keys.has(key)).flatMap(({ rows }) => rows)
  return { rows, points: [...kept, point({ key: ' other', name: 'Other', rows: rest })] }
}
export function Chart({
  base,
  table,
  widget,
}: {
  readonly base: Base
  readonly table: Table
  readonly widget: Widget
}): ReactNode {
  const { rows, points } = pointsOf(base, table, widget)
  if (widget.kind === 'number') {
    const value = measured(base, table, rows, widget.measure),
      field = widget.measure.field === undefined ? undefined : table.fields[widget.measure.field]
    const text =
      typeof value === 'string' && field !== undefined && isDay(field)
        ? value.slice(0, 10)
        : measuredText(table, widget.measure, value)
    return <p className="at-figure">{text}</p>
  }
  if (points.length === 0) return <p className="ao-empty">There is nothing to show yet.</p>
  if (widget.kind === 'bars') return <Bars points={points} />
  if (widget.kind === 'pie') return <Pie points={points} />
  return <Line points={points} by={widget.by === undefined ? undefined : table.fields[widget.by]} />
}
export const Numbers = ({ points }: { readonly points: readonly Point[] }): ReactNode => (
  <div className="at-numbers">
    <table>
      <tbody>
        {points.map(({ key, name, text }) => (
          <tr key={key}>
            <th scope="row">{name}</th>
            <td>{text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

function Bars({ points }: { readonly points: readonly Point[] }): ReactNode {
  const shown = points.slice(0, mostBars),
    high = Math.max(0, ...shown.map(({ value }) => value)),
    low = Math.min(0, ...shown.map(({ value }) => value)),
    span = high - low || 1
  return (
    <div className="at-bars">
      {shown.map(({ key, name, value, text }) => (
        <div key={key} className="at-bar-row" title={`${name}: ${text}`}>
          <span className="at-cut">{name}</span>
          <span className="at-bar-track">
            <i
              data-below={value < 0}
              style={{
                marginInlineStart: `${((Math.min(value, 0) - low) / span) * 100}%`,
                width: `${(Math.abs(value) / span) * 100}%`,
              }}
            />
            <span>{text}</span>
          </span>
        </div>
      ))}
      {points.length <= mostBars ? null : <p className="ao-quiet">and {points.length - mostBars} more</p>}
    </div>
  )
}

const turn = Math.PI * 2
function Pie({ points }: { readonly points: readonly Point[] }): ReactNode {
  const parts = points.filter(({ value }) => value > 0),
    total = parts.reduce((sum, { value }) => sum + value, 0)
  if (total === 0) return <p className="ao-empty">There is nothing to show yet.</p>
  const share = (value: number) => `${Math.round((value / total) * 100)}%`
  const slices = parts.map((point, at) => {
    const from = parts.slice(0, at).reduce((sum, { value }) => sum + value, 0) / total
    return { ...point, from, to: from + point.value / total }
  })
  // The colour belongs to the name, so a part that is empty today does not shift the others.
  const colorOf = (key: string) => (key === ' other' ? 'other' : points.findIndex((point) => point.key === key) + 1)
  return (
    <div className="at-pie">
      <svg
        viewBox="-52 -52 104 104"
        role="img"
        aria-label={parts.map(({ name, value }) => `${name} ${share(value)}`).join(', ')}
      >
        {slices.map(({ key, name, text, from, to, value }) => (
          <path key={key} className="at-slice" data-slot={colorOf(key)} d={ring(from, Math.min(to, from + 0.99999))}>
            <title>{`${name}: ${text} (${share(value)})`}</title>
          </path>
        ))}
      </svg>
      <ul>
        {parts.map(({ key, name, text, value }) => (
          <li key={key}>
            <i className="at-slice-key" data-slot={colorOf(key)} />
            <span className="at-cut">{name}</span>
            <span>{text}</span>
            <span className="ao-quiet">{share(value)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
function ring(from: number, to: number): string {
  const at = (part: number, radius: number) =>
    `${(Math.sin(part * turn) * radius).toFixed(3)} ${(-Math.cos(part * turn) * radius).toFixed(3)}`
  const large = to - from > 0.5 ? 1 : 0
  return `M${at(from, 50)}A50 50 0 ${large} 1 ${at(to, 50)}L${at(to, 30)}A30 30 0 ${large} 0 ${at(from, 30)}Z`
}

const width = 600
const height = 200
const left = 56
/** Round steps for the axis: 1, 2 or 5 times a power of ten. */
function ticksOf(low: number, high: number): readonly number[] {
  const rough = (high - low || 1) / 4,
    power = 10 ** Math.floor(Math.log10(rough)),
    step = ([1, 2, 5, 10].find((one) => one * power >= rough) ?? 10) * power
  const first = Math.floor(low / step),
    last = Math.ceil(high / step)
  return Array.from({ length: Math.max(1, last - first) + 1 }, (_, at) => Number(((first + at) * step).toPrecision(12)))
}
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
function Line({ points, by }: { readonly points: readonly Point[]; readonly by: Field | undefined }): ReactNode {
  const [at, setAt] = useState<number>()
  const values = points.map(({ value }) => value),
    ticks = ticksOf(Math.min(0, ...values), Math.max(...values, 1)),
    low = ticks[0] ?? 0,
    high = ticks.at(-1) ?? 1
  // Days stand as far apart as they are, so a quiet month shows as one.
  const isTime = by !== undefined && isDay(by),
    places = points.map(({ key }, index) => (isTime ? Date.parse(key) : index)),
    first = places[0] ?? 0,
    span = (places.at(-1) ?? 1) - first
  const x = (index: number) =>
      span === 0 ? (left + width) / 2 : left + (((places[index] ?? 0) - first) / span) * (width - left - 12),
    y = (value: number) => 10 + (1 - (value - low) / (high - low || 1)) * (height - 40)
  const chosen = at === undefined ? undefined : points[at]
  const find = (event: PointerEvent<SVGSVGElement>) => {
    const { left: from, width: wide } = event.currentTarget.getBoundingClientRect(),
      pointer = ((event.clientX - from) / wide) * width
    let best = 0
    for (const index of points.keys()) if (Math.abs(x(index) - pointer) < Math.abs(x(best) - pointer)) best = index
    setAt(best)
  }
  return (
    <div className="at-line-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${points.length} points from ${points[0]?.name} to ${points.at(-1)?.name}`}
        onPointerMove={find}
        onPointerLeave={() => setAt(undefined)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="at-axis" x1={left} x2={width} y1={y(tick)} y2={y(tick)} />
            <text x={left - 8} y={y(tick) + 4} textAnchor="end">
              {Math.abs(high) >= 10_000 ? compact.format(tick) : tick.toLocaleString('en-US')}
            </text>
          </g>
        ))}
        <text x={left} y={height - 6}>
          {points[0]?.name}
        </text>
        {points.length < 2 ? null : (
          <text x={width - 4} y={height - 6} textAnchor="end">
            {points.at(-1)?.name}
          </text>
        )}
        {at === undefined ? null : <line className="at-cross" x1={x(at)} x2={x(at)} y1={10} y2={height - 30} />}
        <polyline className="at-trend" points={points.map(({ value }, index) => `${x(index)},${y(value)}`).join(' ')} />
        {points.map(({ key, value }, index) =>
          index === at || index === points.length - 1 ? (
            <circle key={key} className="at-dot" r={4.5} cx={x(index)} cy={y(value)} />
          ) : null,
        )}
      </svg>
      <p className="at-line-said" role="status">
        {chosen === undefined ? (
          <span className="ao-quiet">Point at the line to read it</span>
        ) : (
          `${chosen.name}: ${chosen.text}`
        )}
      </p>
    </div>
  )
}
/** Fields that numbers can be taken from. */
export const canMeasure = (base: Base, table: Table, field: Field): boolean =>
  field.kind === 'number' ||
  field.kind === 'rating' ||
  ((field.kind === 'formula' || field.kind === 'rollup') &&
    Object.values(table.records)
      .slice(0, 50)
      .some((row) => typeof cell(base, table, row, field) === 'number'))
