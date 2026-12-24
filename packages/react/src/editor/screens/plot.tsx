import {
  addsUp,
  type ChartData,
  type ChartWidget,
  type Dot,
  type Field,
  type Mark,
  type Series,
} from '@agent-tables/engine'
import { type MouseEvent, type ReactNode, useState } from 'react'
import { say, sayCount } from '../../words/say.ts'
import { isDay } from '../fields.ts'
import { useSeen } from '../views/use-size.ts'
import { inWords, Legend, type OpenRows, type Readable, Reader, readable, shapeOf } from './reader.tsx'

export const left = 52
export const right = 12
export const head = 8
export const foot = 24
export const letter = 6.4
const mostColumns = 60
const mostDays = 400
const mostDots = 2_000

interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
/** Round steps for the axis: 1, 2 or 5 times a power of ten. */
export function ticksOf(low: number, high: number, about = 4): readonly number[] {
  const rough = (high - low || 1) / about,
    power = 10 ** Math.floor(Math.log10(rough)),
    step = ([1, 2, 5, 10].find((one) => one * power >= rough) ?? 10) * power
  const first = Math.floor(low / step),
    last = Math.ceil(high / step)
  return Array.from({ length: Math.max(1, last - first) + 1 }, (_, at) => Number(((first + at) * step).toPrecision(12)))
}
// The axis is written the way that the values of the chart are, which follow their field.
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const tickText = (tick: number, most: number, field: Field | undefined): string =>
  field?.kind === 'number' && field.format === 'percent'
    ? `${Number((tick * 100).toPrecision(6))}%`
    : most >= 10_000
      ? compact.format(tick)
      : tick.toLocaleString('en-US')
export const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, Math.max(1, most - 1))}…` : text

/** The names that fit below an axis, from left to right, without touching each other or the edges. */
export function labelsThatFit(
  names: readonly { readonly name: string; readonly at: number }[],
  width: number,
): readonly { readonly index: number; readonly text: string; readonly from: number }[] {
  let free = 0
  return names.flatMap(({ name, at }, index) => {
    const text = cut(name, 18),
      size = text.length * letter,
      from = Math.max(left - 8, Math.min(at - size / 2, width - size))
    if (from < free) return []
    free = from + size + 10
    return [{ index, text, from }]
  })
}

/** The drawing fills its box, one unit for one pixel, so text keeps its size. */
export function Drawing({
  children,
  find,
  pointTo,
  press,
}: {
  readonly children: (width: number, height: number) => ReactNode
  /** Which mark is nearest to a place in a drawing of this size. Without it, the marks look out for themselves. */
  readonly find?: (x: number, y: number, width: number, height: number) => number | undefined
  readonly pointTo?: (at: number | undefined) => void
  readonly press?: (at: number) => void
}): ReactNode {
  const [{ width, height }, box] = useSeen(),
    w = Math.max(width, 120),
    h = Math.max(height, 80)
  const at = (event: MouseEvent<SVGSVGElement>) => {
    const from = event.currentTarget.getBoundingClientRect()
    return find?.(((event.clientX - from.left) / from.width) * w, ((event.clientY - from.top) / from.height) * h, w, h)
  }
  return (
    <div className="at-drawing" ref={box}>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        aria-hidden="true"
        onPointerMove={(event) => pointTo?.(at(event))}
        // A finger points at nothing any more by the time it clicks, so this looks again.
        onClick={(event) => {
          const mark = at(event)
          if (mark !== undefined) press?.(mark)
        }}
      >
        {children(w, h)}
      </svg>
    </div>
  )
}
export function Rows({
  ticks,
  y,
  width,
  most,
  field,
}: {
  readonly ticks: readonly number[]
  readonly y: (value: number) => number
  readonly width: number
  readonly most: number
  readonly field: Field | undefined
}): ReactNode {
  return ticks.map((tick) => (
    <g key={tick}>
      <line className="at-axis" data-zero={tick === 0} x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} />
      <text x={left - 8} y={y(tick) + 4} textAnchor="end">
        {tickText(tick, most, field)}
      </text>
    </g>
  ))
}

interface Placed extends Readable {
  readonly key: string
  readonly slot: number
  readonly series: string | undefined
  readonly box: Box
  /** Where the value itself is. */
  readonly to: number
}
const alone: Series = { key: '', name: '', slot: 1 }

/** Columns, lines and areas, over one axis of names or days and one of values. */
export function Plot({
  widget,
  data,
  by,
  of,
  open,
}: {
  readonly widget: ChartWidget
  readonly data: ChartData
  readonly by: Field | undefined
  readonly of: Field | undefined
  readonly open: OpenRows | undefined
}): ReactNode {
  const [strong, stress] = useState<string>()
  const isColumns = widget.kind === 'columns',
    isTime = by !== undefined && isDay(by),
    isStacked = data.series.length > 0 && addsUp(widget.measure) && (widget.kind === 'area' || widget.stacked === true)
  // Of many days the last ones matter. Of many names the first ones do.
  const points = isTime ? data.points.slice(-mostDays) : isColumns ? data.points.slice(0, mostColumns) : data.points,
    more = data.points.length - points.length + data.more
  const series = data.series.length === 0 ? [alone] : data.series,
    partsOf = (at: number): readonly Mark[] => {
      const point = points[at]
      return point === undefined ? [] : data.series.length === 0 ? [point] : point.parts
    }
  /** Where each part starts and ends. Below zero, parts go down from it. */
  const spans = points.map((_, at) => {
    let up = 0,
      down = 0
    return partsOf(at).map(({ value }) => {
      if (!isStacked) return [0, value] as const
      const from = value < 0 ? down : up
      if (value < 0) down += value
      else up += value
      return [from, from + value] as const
    })
  })
  const ends = spans.flat(2),
    low = Math.min(0, ...ends),
    ticks = ticksOf(low, Math.max(...ends, low === 0 && !ends.some((end) => end > 0) ? 1 : 0)),
    [bottom = 0] = ticks,
    top = ticks.at(-1) ?? 1

  const place = (width: number, height: number) => {
    const wide = width - left - right,
      band = wide / Math.max(1, points.length)
    const y = (value: number) => head + (1 - (value - bottom) / (top - bottom || 1)) * (height - head - foot)
    // Days stand as far apart as they are, so a quiet month shows as one.
    const places = points.map(({ key }, at) => (isTime ? Date.parse(key) : at)),
      first = places[0] ?? 0,
      span = (places.at(-1) ?? 0) - first
    const x = (at: number) =>
      isColumns
        ? left + band * (at + 0.5)
        : span === 0
          ? left + wide / 2
          : left + (((places[at] ?? 0) - first) / span) * wide
    const together = isStacked ? 1 : series.length,
      thick = Math.max(1, Math.min(24, (band * 0.72) / together - (together > 1 ? 2 : 0)))
    const marks = points.flatMap((point, at) =>
      partsOf(at).flatMap((part, index): Placed[] => {
        const [from, to] = spans[at]?.[index] ?? [0, 0],
          one = series[index]
        if (one === undefined || (part.rows.length === 0 && (data.series.length > 0 || !addsUp(widget.measure))))
          return []
        const middle = isColumns && !isStacked ? x(at) + (index - (together - 1) / 2) * (thick + 2) : x(at),
          high = y(Math.max(from, to)),
          size = Math.abs(y(from) - y(to))
        return [
          {
            ...readable(point, data.series.length === 0 ? undefined : part),
            key: `${point.key}/${one.key}`,
            slot: one.slot,
            series: data.series.length === 0 ? undefined : one.key,
            box: isColumns
              ? { x: middle - thick / 2, y: high, w: thick, h: Math.max(size, 1) }
              : { x: middle, y: y(to), w: 0, h: 0 },
            to: y(to),
          },
        ]
      }),
    )
    return { marks, x, y }
  }
  // Which marks there are does not depend on the size, so the keyboard can count them.
  const { marks } = place(600, 300)
  if (points.length === 0) return <p className="ao-empty">{say('There is nothing to show yet.')}</p>
  const kind = isColumns ? say('Columns') : widget.kind === 'area' ? say('Areas') : say('Lines')
  return (
    <>
      <Legend series={data.series} strong={strong} stress={stress} />
      <Reader says={inWords(kind, points, points.length + more)} marks={marks} open={open}>
        {(at, pointTo) => (
          <Drawing
            find={(px, py, width, height) => {
              const near = place(width, height).marks.map(({ box }) => {
                const across = Math.max(box.x - px, 0, px - box.x - box.w),
                  down = Math.max(box.y - py, 0, py - box.y - box.h)
                return across * 10_000 + down
              })
              return near.length === 0 ? undefined : near.indexOf(Math.min(...near))
            }}
            pointTo={pointTo}
            press={(index) => {
              const mark = marks[index]
              if (mark !== undefined) open?.(mark.name, mark.rows)
            }}
          >
            {(width, height) => {
              const { marks: placed, x, y } = place(width, height),
                chosen = at === undefined ? undefined : placed[at]
              const labels = labelsThatFit(
                points.map(({ name }, index) => ({ name, at: x(index) })),
                width,
              )
              return (
                <>
                  <Rows ticks={ticks} y={y} width={width} most={Math.max(Math.abs(top), Math.abs(bottom))} field={of} />
                  {labels.map(({ index, text, from }) => (
                    <text key={index} x={from} y={height - 6}>
                      {text}
                    </text>
                  ))}
                  {chosen === undefined || isColumns ? null : (
                    <line className="at-cross" x1={chosen.box.x} x2={chosen.box.x} y1={head} y2={height - foot} />
                  )}
                  {isColumns
                    ? placed.map(({ key, slot, box, series }, index) => (
                        <rect
                          key={key}
                          className="at-part"
                          data-slot={slot}
                          data-at={index === at}
                          data-dim={strong !== undefined && series !== strong}
                          x={box.x}
                          y={box.y}
                          width={box.w}
                          height={box.h}
                          rx={Math.min(3, box.w / 3, box.h / 2)}
                        />
                      ))
                    : series.map((one, index) => (
                        <Trend
                          key={one.key}
                          one={one}
                          isDim={strong !== undefined && one.key !== strong}
                          isArea={widget.kind === 'area'}
                          isStacked={isStacked}
                          dots={points.flatMap((_, place) => {
                            const [from, to] = spans[place]?.[index] ?? [0, 0],
                              isThere = addsUp(widget.measure) || (partsOf(place)[index]?.rows.length ?? 0) > 0
                            return isThere ? [{ x: x(place), from: y(from), to: y(to) }] : []
                          })}
                        />
                      ))}
                  {chosen === undefined || isColumns ? null : (
                    <path
                      className="at-dot"
                      data-slot={chosen.slot}
                      transform={`translate(${chosen.box.x} ${chosen.to})`}
                      d={shapeOf(chosen.slot)}
                    />
                  )}
                </>
              )
            }}
          </Drawing>
        )}
      </Reader>
      {more <= 0 ? null : <p className="ao-quiet">{say('and {count} more', { count: more })}</p>}
    </>
  )
}
function Trend({
  one,
  dots,
  isDim,
  isArea,
  isStacked,
}: {
  readonly one: Series
  readonly dots: readonly { readonly x: number; readonly from: number; readonly to: number }[]
  readonly isDim: boolean
  readonly isArea: boolean
  readonly isStacked: boolean
}): ReactNode {
  const last = dots.at(-1),
    line = dots.map(({ x, to }) => `${x},${to}`),
    back = [...dots].reverse().map(({ x, from }) => `${x},${from}`)
  if (last === undefined) return null
  return (
    <g data-dim={isDim}>
      {isArea ? (
        <polygon
          className="at-area"
          data-slot={one.slot}
          data-stacked={isStacked}
          points={[...line, ...back].join(' ')}
        />
      ) : null}
      <polyline className="at-trend" data-line={one.slot} points={line.join(' ')} />
      <path
        className="at-dot"
        data-slot={one.slot}
        transform={`translate(${last.x} ${last.to})`}
        d={shapeOf(one.slot)}
      />
    </g>
  )
}

export function Scatter({
  x,
  y,
  dots: all,
  series,
  nameOf,
  open,
}: {
  readonly x: Field
  readonly y: Field
  readonly dots: readonly Dot[]
  readonly series: readonly Series[]
  readonly nameOf: (dot: Dot) => string
  readonly open: OpenRows | undefined
}): ReactNode {
  const [strong, stress] = useState<string>()
  // Sorted, so that the arrow keys go from left to right.
  const dots = all.slice(0, mostDots).toSorted((a, b) => a.x - b.x || a.y - b.y)
  if (dots.length === 0) return <p className="ao-empty">{say('No record has both fields yet.')}</p>
  const isTime = isDay(x),
    xs = dots.map((dot) => dot.x),
    ys = dots.map((dot) => dot.y),
    from = Math.min(...xs),
    to = Math.max(...xs),
    across = isTime ? [0, 1, 2, 3].map((part) => from + ((to - from) * part) / 3) : ticksOf(from, to, 5),
    up = ticksOf(Math.min(...ys), Math.max(...ys)),
    [low = 0] = up,
    high = up.at(-1) ?? 1,
    [start = 0] = across,
    end = across.at(-1) ?? 1
  const placeOf = (width: number, height: number) => ({
    px: (value: number) =>
      end === start
        ? (left + width - right) / 2
        : left + 8 + ((value - start) / (end - start)) * (width - left - right - 16),
    py: (value: number) => head + (1 - (value - low) / (high - low || 1)) * (height - head - foot),
  })
  const marks = dots.map((dot) => ({
    name: nameOf(dot),
    text: `${x.name} ${dot.texts[0]}, ${y.name} ${dot.texts[1]}`,
    rows: [dot.row],
  }))
  const strongSlot = series.find(({ key }) => key === strong)?.slot
  return (
    <>
      <Legend series={series} strong={strong} stress={stress} />
      <Reader
        says={sayCount(
          all.length,
          '{count} record by {across}, from {from} to {to}, and {up}.',
          '{count} records by {across}, from {from} to {to}, and {up}.',
          { across: x.name, from: dots[0]?.texts[0] ?? '', to: dots.at(-1)?.texts[0] ?? '', up: y.name },
        )}
        marks={marks}
        open={open}
      >
        {(at, pointTo) => (
          <Drawing
            find={(cx, cy, width, height) => {
              const { px, py } = placeOf(width, height),
                near = dots.map((dot) => Math.hypot(px(dot.x) - cx, py(dot.y) - cy)),
                best = Math.min(...near)
              return best > 24 ? undefined : near.indexOf(best)
            }}
            pointTo={pointTo}
            press={(index) => {
              const mark = marks[index]
              if (mark !== undefined) open?.(mark.name, mark.rows)
            }}
          >
            {(width, height) => {
              const { px, py } = placeOf(width, height)
              return (
                <>
                  <Rows ticks={up} y={py} width={width} most={Math.max(Math.abs(low), Math.abs(high))} field={y} />
                  {(end === start ? [start] : across).map((tick, index) => (
                    <text
                      key={tick}
                      x={px(tick)}
                      y={height - 6}
                      textAnchor={index === 0 ? 'start' : index === across.length - 1 ? 'end' : 'middle'}
                    >
                      {isTime ? new Date(tick).toISOString().slice(0, 10) : tickText(tick, Math.abs(end), x)}
                    </text>
                  ))}
                  {dots.map((dot, index) => (
                    <path
                      key={dot.row.id}
                      className="at-dot"
                      data-slot={dot.slot}
                      data-at={index === at}
                      data-dim={strongSlot !== undefined && dot.slot !== strongSlot}
                      transform={`translate(${px(dot.x)} ${py(dot.y)})`}
                      d={shapeOf(dot.slot)}
                    />
                  ))}
                </>
              )
            }}
          </Drawing>
        )}
      </Reader>
      <p className="ao-quiet">
        {say('Across: {across}. Up: {up}.', { across: x.name, up: y.name })}
        {all.length <= dots.length
          ? null
          : ` ${say('The first {shown} of {count} records.', { shown: mostDots, count: all.length })}`}
      </p>
    </>
  )
}
