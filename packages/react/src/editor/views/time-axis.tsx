import { type Color, planOf, type Row, type Scale } from '@agent-tables/engine'
import { type ReactNode, useRef } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { addMonths, monthStart, said, today, weekday } from './days.ts'
import type { ViewProps } from './grid.tsx'
import { slipText } from './saved-plans.tsx'
import { dragKeys, type TimeDrag } from './use-time-drag.ts'

/** The names of the rows stand left of the time. */
export const nameWidth = 200
type AxisScale = Exclude<Scale, 'list'>
/** `wide` is one day in pixels, `before` the days that show before today, `step` how many months the arrows go. */
const scales: Readonly<
  Record<
    AxisScale,
    {
      readonly says: () => string
      readonly wide: number
      readonly months: number
      readonly step: number
      readonly before: number
    }
  >
> = {
  day: { says: () => say('Days'), wide: 56, months: 2, step: 1, before: 3 },
  week: { says: () => say('Weeks'), wide: 28, months: 3, step: 1, before: 9 },
  month: { says: () => say('Months'), wide: 10, months: 8, step: 1, before: 31 },
  quarter: { says: () => say('Quarters'), wide: 4, months: 24, step: 3, before: 90 },
  year: { says: () => say('Years'), wide: 1.2, months: 72, step: 12, before: 365 },
}
export interface Axis {
  readonly scale: AxisScale
  /** Which marks stand on top. Finer ones need more room. */
  readonly marks: AxisScale
  readonly setScale: (scale: AxisScale) => void
  readonly from: number
  readonly to: number
  /** Without a day, it goes back to today. */
  readonly setFrom: (day: number | undefined) => void
  readonly wide: number
  readonly width: number
  /** Where a day begins, in pixels from the left of the row. */
  readonly at: (day: number) => number
}
/** The finest marks that have room for their words where a day is this wide. */
const marksFor = (wide: number): AxisScale =>
  wide >= 44 ? 'day' : wide >= 3.2 ? 'week' : wide >= 0.95 ? 'quarter' : 'year'
export function useAxis({
  base,
  table,
  view,
  rows,
  look,
  setLook,
  paper,
}: Pick<ViewProps, 'base' | 'table' | 'view' | 'rows' | 'look' | 'setLook' | 'paper'>): Axis {
  const given = look.scale ?? view.scale,
    scale = given === undefined || given === 'list' ? 'month' : given,
    { months, before } = scales[scale]
  const from = look.day ?? today() - before,
    until = addMonths(from, months),
    // Paper ends a week after the last record, so that empty months do not squeeze the others.
    lasts =
      paper === undefined
        ? []
        : planOf(base, table, view, rows).tasks.flatMap(({ first, last }) =>
            last >= from && first < until ? [last + 8] : [],
          ),
    to = lasts.length === 0 ? until : Math.min(until, Math.max(from + 28, ...lasts)),
    // On paper all of it has to fit beside the names.
    wide = paper === undefined ? scales[scale].wide : (paper.width - nameWidth) / (to - from)
  return {
    scale,
    marks: paper === undefined ? scale : marksFor(wide),
    setScale: (next) => setLook({ ...look, scale: next }),
    from,
    to,
    setFrom: (day) => setLook({ ...look, day }),
    wide,
    width: nameWidth + (to - from) * wide,
    at: (day) => nameWidth + (day - from) * wide,
  }
}
export function AxisHead({ axis, children }: { readonly axis: Axis; readonly children: ReactNode }): ReactNode {
  const { scale, setScale, from, setFrom } = axis,
    { step } = scales[scale],
    head = useRef<HTMLDivElement>(null)
  return (
    <div ref={head} className="ao-row at-calendar-head">
      {children}
      {(Object.keys(scales) as AxisScale[]).map((one) => (
        <Press key={one} says={scales[one].says()} on={one === scale} onPress={() => setScale(one)} />
      ))}
      <Press
        says={say('Today')}
        onPress={() => {
          setFrom(undefined)
          head.current?.parentElement?.querySelector('.at-scroll')?.scrollTo({ left: 0 })
        }}
      />
      <IconPress icon="left" says={say('Earlier')} onPress={() => setFrom(addMonths(from, -step))} />
      <IconPress icon="right" says={say('Later')} onPress={() => setFrom(addMonths(from, step))} />
    </div>
  )
}
/** The days on top, the lines down from them, and today. Its parent holds the rows. */
export function AxisDays({ axis, hasWeekends }: { readonly axis: Axis; readonly hasWeekends?: boolean }): ReactNode {
  const { marks: scale, from, to, wide, at } = axis,
    now = today()
  const months: number[] = []
  for (let month = monthStart(from); month < to; month = addMonths(month, 1)) months.push(month)
  const saturdays: number[] = []
  for (let day = from - weekday(from) - 2; day < to; day += 7) if (day + 2 > from) saturdays.push(day)
  const isLong = scale === 'quarter' || scale === 'year',
    isFirst = (month: number, every: number) => new Date(month * 86_400_000).getUTCMonth() % every === 0
  const starts = months.filter((month) => month >= from),
    /** The first one begins before the edge. It shows if its name fits before the next. */
    named = isLong ? months.filter((month) => month === months[0] || isFirst(month, 12)) : months,
    tops = named.filter((month, index) => month >= from || at(named[index + 1] ?? to) - nameWidth > 110),
    days = Array.from({ length: to - from }, (_, index) => from + index)
  const marks =
    scale === 'year'
      ? starts.filter((month) => isFirst(month, wide < 0.35 ? 6 : 3))
      : scale === 'quarter'
        ? starts
        : scale === 'day'
          ? days
          : days.filter((day) => weekday(day) === 0)
  return (
    <>
      {!hasWeekends || isLong
        ? null
        : // Boxes and no gradient, because a gradient that repeats is drawn at another size in a PDF.
          saturdays.map((day) => (
            <i
              key={day}
              className="at-weekend"
              style={{ left: at(Math.max(day, from)), width: (Math.min(day + 2, to) - Math.max(day, from)) * wide }}
            />
          ))}
      <div className="at-time-head">
        {tops.map((month) => (
          <span key={month} style={{ left: Math.max(nameWidth, at(month)) }}>
            {said(month, isLong ? { year: 'numeric' } : { month: 'long', year: 'numeric' })}
          </span>
        ))}
        {marks.map((day) => (
          <span key={day} className="at-monday" style={{ left: at(day) }}>
            {said(
              day,
              isLong ? { month: 'short' } : scale === 'day' ? { weekday: 'short', day: 'numeric' } : { day: 'numeric' },
            )}
          </span>
        ))}
      </div>
      {(scale === 'year' ? starts.filter((month) => isFirst(month, 12)) : starts).map((month) => (
        <i key={month} className="at-time-line" style={{ left: at(month) }} />
      ))}
      {now < from || now >= to ? null : <i className="at-time-now" style={{ left: at(now + 0.5) }} />}
    </>
  )
}

/** One record on the axis, in a timeline and in a gantt. */
export function TimeBar({
  axis: { from, to, wide, at },
  drag,
  row,
  name,
  color,
  first,
  last,
  top,
  open,
  isMilestone = false,
  isCritical = false,
  done,
  planned,
}: {
  readonly axis: Axis
  readonly drag: TimeDrag
  readonly row: Row
  readonly name: string
  readonly color: Color | undefined
  readonly first: number
  readonly last: number
  /** Pixels from the top, where several share a row. */
  readonly top?: number
  readonly open: (record: string) => void
  readonly isMilestone?: boolean
  readonly isCritical?: boolean
  readonly done?: number | undefined
  /** Where it was in a saved plan. It shows as a thin bar below. */
  readonly planned?: { readonly first: number; readonly last: number } | undefined
}): ReactNode {
  const isPlanSeen = planned !== undefined && planned.last >= from && planned.first < to,
    slip = planned === undefined ? undefined : slipText(last - planned.last)
  const under =
    planned === undefined || slip === undefined ? null : (
      <>
        {!isPlanSeen ? null : (
          <i
            className="at-planned"
            style={{
              left: at(Math.max(planned.first, from)),
              width: Math.max(4, at(Math.min(planned.last + 1, to)) - at(Math.max(planned.first, from)) - 2),
            }}
          />
        )}
        {last === planned.last || last < from || last >= to ? null : (
          <span
            className="at-slip"
            data-late={last > planned.last}
            style={{ left: at(Math.max(last, planned.last) + 1) + 4 }}
          >
            {slip}
          </span>
        )}
      </>
    )
  if (last < from || first >= to) return under
  const left = at(Math.max(first, from)),
    width = isMilestone ? 18 : Math.max(6, at(Math.min(last + 1, to)) - left - 2),
    mayPull = drag.mayStretch && !isMilestone,
    medium = { dateStyle: 'medium' } as const,
    when =
      first === last
        ? said(first, medium)
        : say('{from} to {to}', { from: said(first, medium), to: said(last, medium) }),
    how = [
      when,
      ...(done === undefined ? [] : [say('{share} done', { share: `${Math.round(done * 100)}%` })]),
      ...(slip === undefined ? [] : [slip]),
    ],
    all = [
      name,
      ...(isMilestone ? [say('milestone')] : []),
      ...how,
      ...(isCritical ? [say('on the critical path')] : []),
    ]
  return (
    <>
      {under}
      <button
        type="button"
        className="at-bar"
        data-color={color}
        data-record={row.id}
        data-milestone={isMilestone || undefined}
        data-critical={isCritical || undefined}
        style={{ left: isMilestone ? at(first + 0.5) - 9 : left, width, ...(top === undefined ? {} : { top }) }}
        title={`${name}\n${how.join(', ')}`}
        aria-label={all.join(', ')}
        aria-description={drag.mayMove ? dragKeys() : undefined}
        {...drag.hold(
          row,
          (event) => (event.clientX / wide) * 1_440,
          { side: 1_440, grain: 1_440 },
          () => open(row.id),
        )}
      >
        {done === undefined || isMilestone ? null : <i className="at-bar-done" style={{ width: `${done * 100}%` }} />}
        {mayPull && first >= from && width > 24 ? <i data-part="start" /> : null}
        {width > 60 ? <span className="at-bar-name">{name}</span> : null}
        {mayPull && last < to && width > 12 ? <i data-part="end" /> : null}
      </button>
    </>
  )
}
