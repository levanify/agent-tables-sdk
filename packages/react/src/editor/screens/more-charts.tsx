import {
  type ChartData,
  type ChartWidget,
  type Field,
  type Figure,
  isSameUnit,
  type Mark,
  mostSeries,
  otherKey,
  type Point,
  type Series,
  stepsOf,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { say } from '../../words/say.ts'
import { ring, tilesOf } from './arcs.ts'
import { measureName, measureOf } from './names.ts'
import { cut, Drawing, foot, head, labelsThatFit, left, letter, Rows, right, ticksOf } from './plot.tsx'
import { inWords, Legend, type OpenRows, type Readable, Reader, readable, shapeOf } from './reader.tsx'

export interface ChartProps {
  readonly table: Table
  readonly widget: ChartWidget
  readonly data: ChartData
  readonly open: OpenRows | undefined
}
const share = (part: number): string => `${Math.round(part * 100)}%`
const nothing = () => <p className="ao-empty">{say('There is nothing to show yet.')}</p>
const Below = ({ more }: { readonly more: number }): ReactNode =>
  more <= 0 ? null : <p className="ao-quiet">{say('and {count} more', { count: more })}</p>
const alone: Series = { key: '', name: '', slot: 1 }
const partsOf = (data: ChartData, point: Point): readonly Mark[] => (data.series.length === 0 ? [point] : point.parts)
const highest = (values: readonly number[]): number => Math.max(0, ...values)

/** Several values around a point, one ring for each series. */
export function Radar({ widget, data, open, of }: ChartProps & { readonly of: Field | undefined }): ReactNode {
  const [strong, stress] = useState<string>()
  const { points, series: all } = data
  if (points.length === 0) return nothing()
  if (points.length < 3)
    return (
      <p className="ao-empty">
        {say('A radar needs at least three values to go around. Take another field, or columns.')}
      </p>
    )
  const series = all.length === 0 ? [alone] : all,
    values = points.flatMap((point) => partsOf(data, point).map(({ value }) => value)),
    ticks = ticksOf(Math.min(0, ...values), highest(values) || 1, 3),
    [low = 0] = ticks,
    high = ticks.at(-1) ?? 1
  const isThere = ({ rows, text }: Mark) => rows.length > 0 || text !== ''
  const dots = points.flatMap((point, spoke) =>
      partsOf(data, point).flatMap((part, at) => {
        const one = series[at]
        return one === undefined || !isThere(part) ? [] : [{ point, part, spoke, one }]
      }),
    ),
    marks = dots.map(({ point, part }) => readable(point, all.length === 0 ? undefined : part))
  const placeOf = (width: number, height: number) => {
    const radius = Math.max(20, Math.min(width / 2 - 64, height / 2 - 20))
    return (spoke: number, part: number) => {
      const angle = (spoke / points.length) * Math.PI * 2
      return {
        x: width / 2 + Math.sin(angle) * radius * part,
        y: height / 2 - Math.cos(angle) * radius * part,
      }
    }
  }
  const partOf = (value: number) => (value - low) / (high - low || 1)
  return (
    <>
      <Legend series={all} strong={strong} stress={stress} />
      <Reader says={inWords(say('Radar'), points, points.length + data.more)} marks={marks} open={open}>
        {(at, pointTo) => (
          <Drawing
            find={(px, py, width, height) => {
              const place = placeOf(width, height),
                near = dots.map(({ spoke, part }) => {
                  const { x, y } = place(spoke, partOf(part.value))
                  return Math.hypot(x - px, y - py)
                }),
                best = Math.min(...near)
              return best > 40 ? undefined : near.indexOf(best)
            }}
            pointTo={pointTo}
            press={(index) => {
              const mark = marks[index]
              if (mark !== undefined) open?.(mark.name, mark.rows)
            }}
          >
            {(width, height) => {
              const place = placeOf(width, height),
                line = (corners: readonly { readonly x: number; readonly y: number }[]) =>
                  corners.map(({ x, y }) => `${x},${y}`).join(' ')
              return (
                <>
                  {ticks.slice(1).map((tick) => (
                    <polygon
                      key={tick}
                      className="at-axis at-ring"
                      points={line(points.map((_, spoke) => place(spoke, partOf(tick))))}
                    />
                  ))}
                  {points.map((point, spoke) => {
                    const end = place(spoke, 1),
                      name = place(spoke, 1.08),
                      across = name.x - width / 2
                    return (
                      <g key={point.key}>
                        <line className="at-axis" x1={width / 2} y1={height / 2} x2={end.x} y2={end.y} />
                        <text
                          x={name.x}
                          y={name.y + 4}
                          textAnchor={Math.abs(across) < 4 ? 'middle' : across > 0 ? 'start' : 'end'}
                        >
                          {cut(point.name, 10)}
                        </text>
                      </g>
                    )
                  })}
                  {series.map((one) => {
                    const own = dots.filter((dot) => dot.one === one),
                      corners = line(own.map(({ spoke, part }) => place(spoke, partOf(part.value))))
                    return (
                      <g key={one.key} data-dim={strong !== undefined && one.key !== strong}>
                        <polygon className="at-area" data-slot={one.slot} points={corners} />
                        <polygon className="at-trend" data-line={one.slot} points={corners} />
                      </g>
                    )
                  })}
                  {dots.map(({ spoke, part, one }, index) => {
                    const { x, y } = place(spoke, partOf(part.value))
                    return (
                      <path
                        key={`${spoke} ${one.key}`}
                        className="at-dot"
                        data-slot={one.slot}
                        data-at={index === at}
                        data-dim={strong !== undefined && one.key !== strong}
                        transform={`translate(${x} ${y})`}
                        d={shapeOf(one.slot)}
                      />
                    )
                  })}
                </>
              )
            }}
          </Drawing>
        )}
      </Reader>
      <p className="ao-quiet">
        {say('The outer ring is {number}: {measure}.', {
          // The way that the values of the chart are written.
          number: high.toLocaleString('en-US'),
          measure: measureOf(widget.measure.how, of?.name ?? ''),
        })}
      </p>
      <Below more={data.more} />
    </>
  )
}

/** How much is left at each stage, against the first one. */
export function Funnel({ data, open }: ChartProps): ReactNode {
  const { points, more } = data,
    most = highest(points.map(({ value }) => value)),
    first = points[0]?.value ?? 0
  if (most === 0) return nothing()
  const stages = points.map((point, at) => {
    const before = points[at - 1]?.value ?? 0
    return {
      ...point,
      left: first > 0 ? share(point.value / first) : '',
      // How many went on from the stage before.
      went:
        at === 0 || before <= 0
          ? ''
          : say('{share} of {whole}', { share: share(point.value / before), whole: points[at - 1]?.name ?? '' }),
    }
  })
  const marks = stages.map(({ name, text, rows, went }) => ({
    name,
    text: went === '' ? text : `${text}, ${went}`,
    rows,
  }))
  return (
    <>
      <Reader says={inWords(say('Funnel'), marks, marks.length + more)} marks={marks} open={open}>
        {(at, pointTo) => (
          <div className="at-bars at-funnel" aria-hidden="true">
            {stages.map((stage, index) => (
              <div key={stage.key} className="at-bar-row" onPointerEnter={() => pointTo(index)}>
                <span className="at-cut" title={stage.name}>
                  {stage.name}
                </span>
                <span className="at-bar-track">
                  {/** biome-ignore lint/a11y/useKeyWithClickEvents: the arrow keys and Enter of the reader around the parts do the same */}
                  <i
                    className="at-part"
                    data-slot={1}
                    data-at={index === at}
                    style={{
                      left: `${50 - (Math.max(0, stage.value) / most) * 50}%`,
                      width: `${(Math.max(0, stage.value) / most) * 100}%`,
                    }}
                    onClick={() => open?.(stage.name, stage.rows)}
                  />
                </span>
                <span>{stage.text}</span>
                <span className="ao-quiet">{stage.left}</span>
              </div>
            ))}
          </div>
        )}
      </Reader>
      <Below more={more} />
    </>
  )
}

/** The parts of a whole as areas. Their names stand on them, so many can share one colour. */
export function Treemap({ data: { points }, open }: ChartProps): ReactNode {
  const parts = points
      .map((point, at) => ({
        ...point,
        // The colour belongs to the name, so a part that is empty today does not shift the others.
        slot: point.key === otherKey ? mostSeries + 1 : points.length > mostSeries + 1 ? 1 : at + 1,
      }))
      .filter(({ value }) => value > 0)
      .sort((a, b) => b.value - a.value),
    total = parts.reduce((sum, { value }) => sum + value, 0)
  if (total === 0) return nothing()
  const marks = parts.map(({ name, text, rows, value }) => ({ name, text: `${text} (${share(value / total)})`, rows }))
  return (
    <Reader says={inWords(say('Treemap'), marks, marks.length)} marks={marks} open={open}>
      {(at, pointTo) => (
        <Drawing>
          {(width, height) =>
            tilesOf(
              parts.map(({ value }) => value),
              width,
              height,
            ).map(({ x, y, w, h }, index) => {
              const part = parts[index],
                mark = marks[index],
                room = Math.floor((w - 14) / letter)
              return part === undefined || mark === undefined ? null : (
                <g key={part.key} onPointerEnter={() => pointTo(index)} onClick={() => open?.(mark.name, mark.rows)}>
                  <rect
                    className="at-part"
                    data-slot={part.slot}
                    data-at={index === at}
                    x={x + 1}
                    y={y + 1}
                    width={Math.max(0, w - 2)}
                    height={Math.max(0, h - 2)}
                    rx={Math.min(3, w / 4, h / 4)}
                  />
                  {h < 20 || room < 3 ? null : (
                    <text className="at-on-color" x={x + 8} y={y + 16}>
                      {cut(part.name, room)}
                    </text>
                  )}
                  {h < 36 || room < part.text.length ? null : (
                    <text className="at-on-color" x={x + 8} y={y + 31}>
                      {part.text}
                    </text>
                  )}
                </g>
              )
            })
          }
        </Drawing>
      )}
    </Reader>
  )
}

/** How much goes from each value of one field to each value of another. */
export function Sankey({ data: { points, series }, open }: ChartProps): ReactNode {
  const [strong, stress] = useState<string>()
  const links = points.flatMap((point, from) =>
      point.parts.flatMap((part, to) => {
        const one = series[to]
        return part.value > 0 && one !== undefined ? [{ point, part, from, to, slot: one.slot }] : []
      }),
    ),
    total = links.reduce((sum, { part }) => sum + part.value, 0)
  if (total === 0) return nothing()
  const marks = links.map(({ point, part }) => ({
    name: say('{from} to {to}', { from: point.name, to: part.name }),
    text: `${part.text} (${share(part.value / total)})`,
    rows: part.rows,
  }))
  const sums = (side: 'from' | 'to', count: number) =>
    Array.from({ length: count }, (_, at) =>
      links.filter((link) => link[side] === at).reduce((sum, { part }) => sum + part.value, 0),
    )
  const outs = sums('from', points.length),
    ins = sums('to', series.length),
    space = 8,
    thick = 10
  /** Where the nodes of one side stand. Both sides have the same scale. */
  const stand = (all: readonly number[], height: number, scale: number) => {
    let y = Math.max(
      0,
      (height - all.reduce((sum, value) => sum + (value > 0 ? value * scale + space : 0), -space)) / 2,
    )
    return all.map((value) => {
      const top = y
      if (value > 0) y += value * scale + space
      return { top, h: value * scale }
    })
  }
  const rowsOfLinks = (match: (link: (typeof links)[number]) => boolean) =>
    links.filter(match).flatMap(({ part }) => part.rows)
  return (
    <>
      <Legend series={series.filter((_, to) => (ins[to] ?? 0) > 0)} strong={strong} stress={stress} />
      <Reader says={inWords(say('Flow'), marks, marks.length)} marks={marks} open={open}>
        {(at, pointTo) => (
          <Drawing>
            {(width, height) => {
              const most = Math.max(outs.filter((one) => one > 0).length, ins.filter((one) => one > 0).length),
                scale = Math.max(1, height - 4 - space * (most - 1)) / total,
                edge = Math.min(110, width * 0.28),
                room = Math.max(3, Math.floor((edge - 14) / letter)),
                lefts = stand(outs, height, scale),
                rights = stand(ins, height, scale),
                gone = outs.map(() => 0),
                come = ins.map(() => 0),
                [x1, x2] = [edge + thick, width - edge - thick],
                middle = (x1 + x2) / 2
              const ribbons = links.map(({ from, to, part }) => {
                const h = part.value * scale,
                  y1 = (lefts[from]?.top ?? 0) + (gone[from] ?? 0),
                  y2 = (rights[to]?.top ?? 0) + (come[to] ?? 0)
                gone[from] = (gone[from] ?? 0) + h
                come[to] = (come[to] ?? 0) + h
                return `M${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}V${y2 + h}C${middle} ${y2 + h} ${middle} ${y1 + h} ${x1} ${y1 + h}Z`
              })
              return (
                <>
                  {links.map(({ point, part, slot }, index) => (
                    <path
                      key={`${point.key}/${part.key}`}
                      className="at-flow"
                      data-slot={slot}
                      data-at={index === at}
                      data-dim={strong !== undefined && part.key !== strong}
                      d={ribbons[index]}
                      onPointerEnter={() => pointTo(index)}
                      onClick={() => open?.(marks[index]?.name ?? '', part.rows)}
                    />
                  ))}
                  {points.map((point, from) => {
                    const { top = 0, h = 0 } = lefts[from] ?? {}
                    return h === 0 ? null : (
                      <g
                        key={point.key}
                        onClick={() =>
                          open?.(
                            point.name,
                            rowsOfLinks((link) => link.from === from),
                          )
                        }
                      >
                        <rect
                          className="at-part at-node"
                          x={edge}
                          y={top}
                          width={thick}
                          height={Math.max(1, h)}
                          rx={2}
                        />
                        <text x={edge - 6} y={top + h / 2 + 4} textAnchor="end">
                          {cut(point.name, room)}
                        </text>
                      </g>
                    )
                  })}
                  {series.map((one, to) => {
                    const { top = 0, h = 0 } = rights[to] ?? {}
                    return h === 0 ? null : (
                      <g
                        key={one.key}
                        onClick={() =>
                          open?.(
                            one.name,
                            rowsOfLinks((link) => link.to === to),
                          )
                        }
                      >
                        <rect
                          className="at-part"
                          data-slot={one.slot}
                          x={width - edge - thick}
                          y={top}
                          width={thick}
                          height={Math.max(1, h)}
                          rx={2}
                        />
                        <text x={width - edge + 6} y={top + h / 2 + 4}>
                          {cut(one.name, room)}
                        </text>
                      </g>
                    )
                  })}
                </>
              )
            }}
          </Drawing>
        )}
      </Reader>
    </>
  )
}

/** One number on half a ring that ends at its target. */
export function Gauge({
  title,
  figure: { text, rows, target },
  open,
}: {
  readonly title: string
  readonly figure: Figure
  readonly open: OpenRows | undefined
}): ReactNode {
  const part = Math.max(0, Math.min(1, target?.share ?? 0)),
    said =
      target === undefined
        ? text
        : `${text}, ${say('{share} of {whole}', { share: share(target.share), whole: target.text })}`
  return (
    <div className="at-gauge">
      <svg
        viewBox="-52 -52 104 56"
        role="meter"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(part * 100)}
        aria-valuetext={said}
      >
        <path className="at-gauge-track" d={ring(-0.25, 0.25, 38)} />
        {part === 0 ? null : <path data-slot={1} d={ring(-0.25, -0.25 + part / 2, 38)} />}
      </svg>
      {open === undefined ? (
        <span className="at-figure">{text}</span>
      ) : (
        <button type="button" className="at-figure" title={say('Show the records')} onClick={() => open(title, rows)}>
          {text}
        </button>
      )}
      <p className="ao-quiet">
        {target === undefined
          ? say('Nothing to measure yet')
          : say('{share} of {whole}', { share: share(target.share), whole: target.text })}
      </p>
    </div>
  )
}

/** A table of two fields in shades of one colour: the darker, the more. */
export function Heatmap({ data, open }: ChartProps): ReactNode {
  const { points, series, more } = data,
    cells = points.flatMap((point) => point.parts.map((part) => ({ point, part }))),
    values = cells.filter(({ part }) => part.rows.length > 0).map(({ part }) => part)
  if (values.length === 0) return nothing()
  const most = values.reduce((one, other) => (other.value > one.value ? other : one)),
    least = values.reduce((one, other) => (other.value < one.value ? other : one)),
    from = Math.min(0, least.value),
    shade = (value: number) => 8 + ((value - from) / (most.value - from || 1)) * 57
  const marks = cells.map(
    ({ point, part }): Readable => ({
      ...readable(point, part),
      text: part.rows.length === 0 ? 'nothing' : part.text,
    }),
  )
  const said =
    values.length === 0
      ? []
      : cells.filter(({ part }) => part.rows.length > 0).map(({ point, part }) => readable(point, part))
  return (
    <>
      <Reader says={inWords(say('Heatmap'), said, said.length)} marks={marks} open={open}>
        {(at, pointTo) => (
          <div
            className="at-heat"
            aria-hidden="true"
            style={{ gridTemplateColumns: `minmax(56px, auto) repeat(${series.length}, minmax(34px, 1fr))` }}
          >
            <span />
            {series.map(({ key, name }) => (
              <span key={key} className="at-cut" title={name}>
                {name}
              </span>
            ))}
            {points.map((point, row) => [
              <span key={point.key} className="at-cut" title={point.name}>
                {point.name}
              </span>,
              ...point.parts.map((part, column) => {
                const index = row * series.length + column,
                  isThere = part.rows.length > 0
                return (
                  <button
                    key={`${point.key}/${part.key}`}
                    type="button"
                    tabIndex={-1}
                    className="at-heat-cell"
                    data-at={index === at}
                    style={isThere ? ({ '--shade': `${shade(part.value)}%` } as object) : undefined}
                    onPointerEnter={() => pointTo(index)}
                    onClick={() => isThere && open?.(readable(point, part).name, part.rows)}
                  >
                    {isThere ? part.text : ''}
                  </button>
                )
              }),
            ])}
          </div>
        )}
      </Reader>
      <p className="ao-quiet at-heat-key">
        {least.text}
        <i aria-hidden="true" />
        {most.text}
      </p>
      <Below more={more} />
    </>
  )
}

const ways = (): readonly Series[] => [
  { key: 'up', name: say('Adds'), slot: 1 },
  { key: 'down', name: say('Takes away'), slot: 2 },
  { key: 'total', name: say('Total'), slot: mostSeries + 1 },
]
/** How each part adds to the total. */
export function Waterfall({ data, open, of }: ChartProps & { readonly of: Field | undefined }): ReactNode {
  const [strong, stress] = useState<string>()
  const { points, total } = data,
    tiers = stepsOf(points),
    sum = tiers.at(-1)?.to ?? 0
  if (points.length === 0 || total === undefined) return nothing()
  const bars = [
      ...points.map((point, at) => {
        const { from, to } = tiers[at] ?? { from: 0, to: 0 }
        return { point, from, to, way: point.value < 0 ? 'down' : 'up' }
      }),
      { point: total, from: 0, to: sum, way: 'total' },
    ],
    ends = bars.flatMap(({ from, to }) => [from, to]),
    ticks = ticksOf(Math.min(0, ...ends), highest(ends) || (Math.min(...ends) < 0 ? 0 : 1)),
    [low = 0] = ticks,
    high = ticks.at(-1) ?? 1
  const marks = bars.map(({ point }) => point)
  const place = (width: number, height: number) => {
    const band = (width - left - right) / bars.length
    return {
      x: (at: number) => left + band * (at + 0.5),
      y: (value: number) => head + (1 - (value - low) / (high - low || 1)) * (height - head - foot),
      thick: Math.max(1, Math.min(40, band * 0.72)),
      band,
    }
  }
  return (
    <>
      <Legend
        series={ways().filter(({ key }) => bars.some(({ way }) => way === key))}
        strong={strong}
        stress={stress}
      />
      <Reader says={inWords(say('Waterfall'), marks, marks.length)} marks={marks} open={open}>
        {(at, pointTo) => (
          <Drawing
            find={(px, _py, width, height) => {
              const { band } = place(width, height)
              return Math.max(0, Math.min(bars.length - 1, Math.floor((px - left) / band)))
            }}
            pointTo={pointTo}
            press={(index) => {
              const mark = marks[index]
              if (mark !== undefined) open?.(mark.name, mark.rows)
            }}
          >
            {(width, height) => {
              const { x, y, thick } = place(width, height)
              return (
                <>
                  <Rows ticks={ticks} y={y} width={width} most={Math.max(Math.abs(low), Math.abs(high))} field={of} />
                  {labelsThatFit(
                    marks.map(({ name }, index) => ({ name, at: x(index) })),
                    width,
                  ).map(({ index, text, from }) => (
                    <text key={index} x={from} y={height - 6}>
                      {text}
                    </text>
                  ))}
                  {bars.map(({ point, from, to, way }, index) => (
                    <g key={point.key} data-dim={strong !== undefined && way !== strong}>
                      {index === bars.length - 1 ? null : (
                        <line
                          className="at-axis"
                          data-zero="true"
                          x1={x(index)}
                          x2={x(index + 1)}
                          y1={y(to)}
                          y2={y(to)}
                        />
                      )}
                      <rect
                        className="at-part"
                        data-slot={ways().find(({ key }) => key === way)?.slot}
                        data-at={index === at}
                        x={x(index) - thick / 2}
                        y={y(Math.max(from, to))}
                        width={thick}
                        height={Math.max(1, Math.abs(y(from) - y(to)))}
                        rx={Math.min(3, thick / 3)}
                      />
                    </g>
                  ))}
                </>
              )
            }}
          </Drawing>
        )}
      </Reader>
    </>
  )
}

const mostPairs = 60
/** The two measures of a combined chart as series, and what each point has of them. */
export function pairOf(table: Table, widget: ChartWidget, data: ChartData, line: readonly Mark[]): ChartData {
  const series = [widget.measure, widget.line ?? widget.measure].map((measure, at) => ({
    key: at === 0 ? 'columns' : 'line',
    name: measureName(table, measure),
    slot: at + 1,
  }))
  return {
    ...data,
    series,
    points: data.points.map((point, at) => ({
      ...point,
      parts: [point, line[at] ?? point].map((mark, side) => ({
        ...mark,
        key: series[side]?.key ?? '',
        name: series[side]?.name ?? '',
      })),
    })),
  }
}
/**
 * Columns of one measure with a line of another. Amounts of one kind share an axis. Others stand one above the
 * other along the same names, because two scales on one chart suggest a link that is not there.
 */
export function Combined({
  table,
  widget,
  data: all,
  open,
  isTime,
}: ChartProps & { /** Of many days the last ones matter. */ readonly isTime: boolean }): ReactNode {
  const [strong, stress] = useState<string>()
  const data = { ...all, points: isTime ? all.points.slice(-mostPairs) : all.points.slice(0, mostPairs) },
    { points, series } = data,
    more = all.points.length - points.length + all.more,
    second = widget.line ?? widget.measure,
    isOne = isSameUnit(table, widget.measure, second)
  if (points.length === 0) return nothing()
  const side = (at: 0 | 1) => points.map(({ parts }) => parts[at]?.value ?? 0),
    scale = (values: readonly number[]) => {
      const ticks = ticksOf(Math.min(0, ...values), highest(values) || 1, isOne ? 4 : 2)
      return { ticks, low: ticks[0] ?? 0, high: ticks.at(-1) ?? 1 }
    },
    scales = isOne
      ? [scale([...side(0), ...side(1)]), scale([...side(0), ...side(1)])]
      : [scale(side(0)), scale(side(1))],
    [columnScale, lineScale] = scales as [ReturnType<typeof scale>, ReturnType<typeof scale>]
  const isThere = ({ rows, text }: Mark) => rows.length > 0 || text !== ''
  const dots = points.flatMap((point, at) =>
      point.parts.flatMap((part, index) => (isThere(part) ? [{ point, part, at, isLine: index === 1 }] : [])),
    ),
    marks = dots.map(({ point, part }) => readable(point, part))
  const place = (width: number, height: number) => {
    const band = (width - left - right) / points.length,
      room = height - head - foot,
      [top, bottom] = isOne
        ? [
            { from: head, h: room },
            { from: head, h: room },
          ]
        : [
            { from: head, h: room * 0.55 },
            { from: head + room * 0.65, h: room * 0.35 },
          ]
    const y =
      ({ low, high }: ReturnType<typeof scale>, { from, h }: { readonly from: number; readonly h: number }) =>
      (value: number) =>
        from + (1 - (value - low) / (high - low || 1)) * h
    return {
      x: (at: number) => left + band * (at + 0.5),
      up: y(columnScale, top as { from: number; h: number }),
      over: y(lineScale, bottom as { from: number; h: number }),
      thick: Math.max(1, Math.min(24, band * 0.72)),
    }
  }
  const fieldOf = (id: string | undefined) => (id === undefined ? undefined : table.fields[id])
  return (
    <>
      <Legend series={series} strong={strong} stress={stress} />
      <Reader says={inWords(say('Columns with a line'), marks, marks.length + more)} marks={marks} open={open}>
        {(at, pointTo) => (
          <Drawing
            find={(px, py, width, height) => {
              const { x, up, over } = place(width, height),
                near = dots.map(
                  (dot) => Math.abs(x(dot.at) - px) * 1_000 + Math.abs((dot.isLine ? over : up)(dot.part.value) - py),
                )
              return near.indexOf(Math.min(...near))
            }}
            pointTo={pointTo}
            press={(index) => {
              const mark = marks[index]
              if (mark !== undefined) open?.(mark.name, mark.rows)
            }}
          >
            {(width, height) => {
              const { x, up, over, thick } = place(width, height),
                own = dots.filter(({ isLine }) => isLine),
                rows = (one: ReturnType<typeof scale>, y: (value: number) => number, field: Field | undefined) => (
                  <Rows
                    ticks={one.ticks}
                    y={y}
                    width={width}
                    most={Math.max(Math.abs(one.low), Math.abs(one.high))}
                    field={field}
                  />
                )
              return (
                <>
                  {rows(columnScale, up, widget.measure.how === 'count' ? undefined : fieldOf(widget.measure.field))}
                  {isOne ? null : rows(lineScale, over, second.how === 'count' ? undefined : fieldOf(second.field))}
                  {labelsThatFit(
                    points.map(({ name }, index) => ({ name, at: x(index) })),
                    width,
                  ).map(({ index, text, from }) => (
                    <text key={index} x={from} y={height - 6}>
                      {text}
                    </text>
                  ))}
                  {dots.map(({ point, part, at: spot, isLine }, index) =>
                    isLine ? null : (
                      <rect
                        key={point.key}
                        className="at-part"
                        data-slot={1}
                        data-at={index === at}
                        data-dim={strong === 'line'}
                        x={x(spot) - thick / 2}
                        y={Math.min(up(0), up(part.value))}
                        width={thick}
                        height={Math.max(1, Math.abs(up(0) - up(part.value)))}
                        rx={Math.min(3, thick / 3)}
                      />
                    ),
                  )}
                  <g data-dim={strong === 'columns'}>
                    <polyline
                      className="at-trend"
                      data-line={2}
                      points={own.map((dot) => `${x(dot.at)},${over(dot.part.value)}`).join(' ')}
                    />
                    {own.map((dot) => (
                      <path
                        key={dot.point.key}
                        className="at-dot"
                        data-slot={2}
                        data-at={dots.indexOf(dot) === at}
                        transform={`translate(${x(dot.at)} ${over(dot.part.value)})`}
                        d={shapeOf(2)}
                      />
                    ))}
                  </g>
                </>
              )
            }}
          </Drawing>
        )}
      </Reader>
      <Below more={more} />
    </>
  )
}
