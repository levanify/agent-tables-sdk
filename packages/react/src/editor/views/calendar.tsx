import { type Color, colorsIn, nameOf, type RawEdit, type Row, type Scale } from '@agent-tables/engine'
import { type CSSProperties, type ReactNode, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import { IconPress, Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { say } from '../../words/say.ts'
import { startValues } from '../fields.ts'
import { hoursSeen, type Paper } from '../print/paper.ts'
import {
  addMonths,
  besideOf,
  dayNumber,
  dayText,
  monthStart,
  piecesOf,
  type Span,
  said,
  spansOf,
  today,
  weekday,
} from './days.ts'
import type { ViewProps } from './grid.tsx'
import { dragKeys, type Spot, type Steps, type TimeDrag, useTimeDrag } from './use-time-drag.ts'

const modes = () => ({ month: say('Month'), week: say('Week'), day: say('Day'), list: say('List') }) as const
const besideNames = () =>
  ({
    month: [say('Month before'), say('Month after')],
    week: [say('Week before'), say('Week after')],
    day: [say('Day before'), say('Day after')],
  }) as const
type Mode = keyof ReturnType<typeof modes>
const isMode = (scale: Scale | undefined): scale is Mode => scale !== undefined && scale in modes()
const aDay = 1_440,
  linesInWeek = 4,
  hourHeight = 44,
  atOnce = 100

/** What every way of looking at a calendar needs. */
interface Shown {
  readonly spans: readonly Span[]
  readonly drag: TimeDrag
  readonly nameOf: (row: Row) => string
  readonly colorOf: (row: Row) => Color | undefined
  readonly open: (record: string) => void
  /** Adds a record on a day, at a minute of it if there is one. */
  readonly add: ((day: number, minute?: number) => void) | undefined
  readonly paper: Paper | undefined
}

export function Calendar({
  host,
  act,
  base,
  table,
  view,
  rows,
  mayEdit,
  open,
  look,
  setLook,
  paper,
}: ViewProps): ReactNode {
  const day = look.day ?? today(),
    setDay = (next: number) => setLook({ ...look, day: next }),
    given = look.scale ?? view.scale,
    mode = isMode(given) ? given : 'month',
    mayWrite = useMayWrite()
  const first = mode === 'month' ? monthStart(day) : mode === 'week' ? day - weekday(day) : day,
    next = mode === 'month' || mode === 'list' ? addMonths(day, 1) : first + (mode === 'week' ? 7 : 1)
  const drag = useTimeDrag({
    act,
    say: host.say,
    base,
    table,
    view,
    rows,
    mayEdit,
    moved: ({ start, end }) => {
      const to = dayNumber(start ?? end ?? dayText(day))
      if (mode !== 'list' && (to < first || to >= next)) setDay(to)
    },
  })
  const field = table.fields[view.start ?? '']
  if (field === undefined)
    return <p className="ao-empty">{say('A calendar needs a date field. Add one, and pick it above.')}</p>
  const colorOf = colorsIn(base, table, view)
  const { spans, undated } = spansOf(base, table, view, drag.rows)
  const add = (on: number, minute?: number) => {
    const id = `r_${newId()}`,
      time = minute === undefined ? '' : `T${timeText(minute)}`,
      values = { ...startValues(table, view, base, mayWrite), [field.id]: `${dayText(on)}${time}` },
      edits: readonly RawEdit[] = [{ edit: 'addRecords', table: table.id, records: [{ id, values }] }]
    if (act(edits, 'Add a record')) open(id)
  }
  const shown: Shown = {
    spans,
    drag,
    colorOf,
    nameOf: (row) => nameOf(base, table, row.id),
    open,
    add: mayEdit && table.source === undefined && field.kind === 'date' && mayWrite(table, field) ? add : undefined,
    paper,
  }
  const months = { month: 'long', year: 'numeric' } as const
  const step = (way: 1 | -1) =>
    setDay(mode === 'month' || mode === 'list' ? addMonths(day, way) : day + way * (mode === 'week' ? 7 : 1))
  const [before, after] = besideNames()[mode === 'list' ? 'month' : mode]
  return (
    <div className="at-calendar" data-screen>
      <div className="ao-row at-calendar-head">
        <b>
          {mode === 'day' || mode === 'list'
            ? said(first, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
            : said(first, months)}
        </b>
        {undated === 0 ? null : <span className="ao-quiet">{say('{count} without a date', { count: undated })}</span>}
        {(Object.keys(modes()) as Mode[]).map((one) => (
          <Press key={one} says={modes()[one]} on={one === mode} onPress={() => setLook({ ...look, scale: one })} />
        ))}
        <Press says={say('Today')} onPress={() => setDay(today())} />
        <IconPress icon="left" says={before} onPress={() => step(-1)} />
        <IconPress icon="right" says={after} onPress={() => step(1)} />
      </div>
      {mode === 'month' ? (
        <Month key={first} shown={shown} month={first} />
      ) : mode === 'list' ? (
        <Coming key={first} shown={shown} from={first} />
      ) : (
        <Hours shown={shown} from={first} days={next - first} hasTimes={field.kind !== 'date' || field.time} />
      )}
    </div>
  )
}

const timeText = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
const under = (event: { readonly clientX: number; readonly clientY: number }, what: string): HTMLElement | undefined =>
  document
    .elementsFromPoint(event.clientX, event.clientY)
    .find((one): one is HTMLElement => one instanceof HTMLElement && one.matches(what))
/** The day the pointer is over, whatever lies on top of it. */
const daySpot: Spot = (event) => {
  const box = under(event, '[data-day]')
  return box === undefined ? undefined : Number(box.getAttribute('data-day')) * aDay
}
const hourSpot: Spot = (event) => {
  const box = under(event, '[data-hours]')
  return box === undefined ? undefined : Number(box.getAttribute('data-day')) * aDay + minuteIn(box, event.clientY)
}
const minuteIn = (box: HTMLElement, y: number): number => {
  const { top, height } = box.getBoundingClientRect()
  return ((y - top) / height) * aDay
}
const inDays: Steps = { side: aDay, up: 7 * aDay, grain: aDay },
  inHours: Steps = { side: aDay, up: 30, grain: 15 }

/** One record, in every way of looking at a calendar. */
function CalendarEvent({
  shown: { drag, nameOf, colorOf, open },
  span: { row, first, last, from, to },
  style,
  ends = 'none',
  isTimed = false,
}: {
  readonly shown: Shown
  readonly span: Span
  readonly style?: CSSProperties
  /** Which of its ends show here and can be pulled. */
  readonly ends?: 'none' | 'start' | 'end' | 'both'
  /** Drawn in the hours of a day, so it moves by minutes. */
  readonly isTimed?: boolean
}): ReactNode {
  const name = nameOf(row),
    medium = { dateStyle: 'medium' } as const,
    time = from === undefined ? '' : `${timeText(from)}`,
    day = said(first, medium),
    when =
      last > first
        ? say('{from} to {to}', { from: day, to: said(last, medium) })
        : from === undefined
          ? day
          : say('{day}, {from} to {to}', { day, from: time, to: timeText(to) })
  return (
    <button
      type="button"
      className="at-event"
      data-record={row.id}
      data-color={colorOf(row)}
      data-timed={isTimed || undefined}
      style={style}
      title={`${name}\n${when}`}
      aria-label={`${name}, ${when}`}
      aria-description={drag.mayMove ? dragKeys() : undefined}
      {...drag.hold(row, isTimed ? hourSpot : daySpot, isTimed ? inHours : inDays, () => open(row.id))}
    >
      {drag.mayStretch && !isTimed && (ends === 'start' || ends === 'both') ? <i data-part="start" /> : null}
      {time === '' ? null : <span className="at-event-time">{time} </span>}
      {name}
      {drag.mayStretch && (isTimed || ends === 'end' || ends === 'both') ? <i data-part="end" /> : null}
    </button>
  )
}
const endsOf = (span: Span, first: number, last: number) =>
  span.first === first ? (span.last === last ? 'both' : 'start') : span.last === last ? 'end' : 'none'

function DayHead({ day, add }: { readonly day: number; readonly add: Shown['add'] }): ReactNode {
  return (
    <span className="at-day-head">
      <time dateTime={dayText(day)}>{said(day, { day: 'numeric' })}</time>
      {add === undefined ? null : (
        <IconPress
          icon="plus"
          says={say('Add on {day}', { day: said(day, { day: 'numeric', month: 'long' }) })}
          onPress={() => add(day)}
        />
      )}
    </span>
  )
}
const Weekdays = ({ from }: { readonly from: number }): ReactNode => (
  <div className="at-week-names">
    {[0, 1, 2, 3, 4, 5, 6].map((at) => (
      <span key={at} className="at-weekday">
        {said(from + at, { weekday: 'short' })}
      </span>
    ))}
  </div>
)

function Month({ shown, month }: { readonly shown: Shown; readonly month: number }): ReactNode {
  const [full, setFull] = useState<number>()
  const next = addMonths(month, 1),
    from = month - weekday(month),
    weeks = Array.from({ length: Math.ceil((next - from) / 7) }, (_, at) => from + at * 7)
  return (
    <div className="at-month">
      <Weekdays from={from} />
      {weeks.map((week) => (
        <Week
          key={week}
          shown={shown}
          from={week}
          isOut={(day) => day < month || day >= next}
          most={full === week || shown.paper !== undefined ? Number.POSITIVE_INFINITY : linesInWeek}
          more={() => setFull(week)}
        />
      ))}
    </div>
  )
}
/** Days beside each other, with the records of whole days on lines across them. */
function Week({
  shown,
  from,
  days = 7,
  isOut,
  most,
  more,
}: {
  readonly shown: Shown
  readonly from: number
  readonly days?: number
  readonly isOut: (day: number) => boolean
  readonly most: number
  readonly more: () => void
}): ReactNode {
  const { spans, add } = shown,
    pieces = piecesOf(spans, from, from + days - 1),
    lines = Math.min(
      most,
      pieces.reduce((count, { line }) => Math.max(count, line + 1), 0),
    ),
    left = Array.from({ length: days }, (_, at) => from + at).map((day) => ({
      day,
      count: pieces.filter(({ first, last, line }) => line >= most && first <= day && last >= day).length,
    }))
  return (
    <div
      className="at-week"
      style={{
        gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))`,
        gridTemplateRows: `28px repeat(${lines}, 22px) minmax(24px, 1fr)`,
      }}
    >
      {left.map(({ day, count }) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the plus in the day does the same.
        <div
          key={day}
          className="at-day"
          data-day={day}
          data-out={isOut(day)}
          data-today={day === today()}
          style={{ gridColumn: day - from + 1 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) add?.(day)
          }}
        >
          <DayHead day={day} add={add} />
          {count === 0 ? null : <Press says={say('{count} more', { count })} onPress={more} />}
        </div>
      ))}
      {pieces.flatMap(({ item, first, last, line }) =>
        line >= most
          ? []
          : [
              <CalendarEvent
                key={item.row.id}
                shown={shown}
                span={item}
                ends={endsOf(item, first, last)}
                style={{ gridColumn: `${first - from + 1} / span ${last - first + 1}`, gridRow: line + 2 }}
              />,
            ],
      )}
    </div>
  )
}

const atSeven = (box: HTMLElement | null): void => {
  if (box !== null) box.scrollTop = 7 * hourHeight
}
/** One or more days with their hours. Records without a time, or over several days, stand above. */
function Hours({
  shown,
  from,
  days,
  hasTimes,
}: {
  readonly shown: Shown
  readonly from: number
  readonly days: number
  readonly hasTimes: boolean
}): ReactNode {
  const { spans, add, paper } = shown,
    // On the screen the hours scroll. On paper only those with records in them show, as high as they fit.
    hours =
      paper === undefined
        ? { from: 0, to: 24 }
        : hoursSeen(spans.filter(({ first }) => first >= from && first < from + days)),
    high = paper === undefined ? hourHeight : Math.min(hourHeight, (paper.room - 160) / (hours.to - hours.from)),
    whole = spans.filter((span) => span.from === undefined),
    all = Array.from({ length: days }, (_, at) => from + at)
  return (
    <div className="at-hours">
      <div className="at-hours-whole" data-only={!hasTimes || undefined}>
        {days === 7 ? <Weekdays from={from} /> : null}
        <Week
          shown={{ ...shown, spans: whole }}
          from={from}
          days={days}
          isOut={() => false}
          most={Number.POSITIVE_INFINITY}
          more={() => undefined}
        />
      </div>
      {!hasTimes ? null : (
        <div className="at-hours-scroll" ref={atSeven}>
          <div
            className="at-hours-days"
            style={{ height: 24 * high, marginTop: -hours.from * high, marginBottom: (hours.to - 24) * high }}
          >
            <div className="at-hours-names" aria-hidden="true">
              {Array.from({ length: 23 }, (_, at) => (
                <span key={at} style={{ top: (at + 1) * high }}>
                  {timeText((at + 1) * 60)}
                </span>
              ))}
            </div>
            {all.map((day) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the plus in the day does the same.
              <div
                key={day}
                className="at-hours-day"
                data-day={day}
                data-hours
                data-today={day === today()}
                style={{ backgroundSize: `100% ${high}px` }}
                onClick={(event) => {
                  if (event.target !== event.currentTarget) return
                  add?.(day, Math.floor(minuteIn(event.currentTarget, event.clientY) / 30) * 30)
                }}
              >
                {besideOf(spans.filter((span) => span.first === day && span.from !== undefined)).map(
                  ({ span, column, columns }) => (
                    <CalendarEvent
                      key={span.row.id}
                      shown={shown}
                      span={span}
                      isTimed
                      style={{
                        top: `${((span.from ?? 0) / aDay) * 100}%`,
                        height: `${(Math.max(30, span.to - (span.from ?? 0)) / aDay) * 100}%`,
                        left: `${(column / columns) * 100}%`,
                        width: `calc(${100 / columns}% - 2px)`,
                      }}
                    />
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** What is still to come from a day on, day by day. */
function Coming({ shown, from }: { readonly shown: Shown; readonly from: number }): ReactNode {
  const [count, setCount] = useState(shown.paper === undefined ? atOnce : shown.spans.length)
  const coming = shown.spans.filter(({ last }) => last >= from),
    byDay = new Map<number, Span[]>()
  for (const span of coming.slice(0, count)) {
    const day = Math.max(from, span.first)
    byDay.set(day, [...(byDay.get(day) ?? []), span])
  }
  if (coming.length === 0) return <p className="ao-empty">{say('Nothing is coming from this day on.')}</p>
  return (
    <div className="at-scroll at-coming">
      {[...byDay].map(([day, spans]) => (
        <section key={day}>
          <h3>
            <time dateTime={dayText(day)}>
              {said(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </time>
          </h3>
          {spans.map((span) => (
            <CalendarEvent key={span.row.id} shown={shown} span={span} />
          ))}
        </section>
      ))}
      {coming.length <= count ? null : (
        <Press
          says={say('Show more ({count})', { count: coming.length - count })}
          onPress={() => setCount(count + atOnce)}
        />
      )}
    </div>
  )
}
