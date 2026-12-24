import { nameOf, type Row } from '@agent-tables/engine'
import { type ReactNode, useRef, useState } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { addMonths, dayIn, monthStart, moved, said, today, weekday } from './days.ts'
import type { ViewProps } from './grid.tsx'

const scales = { Weeks: 28, Months: 10, Quarters: 4 } as const
const shownMonths = { Weeks: 2, Months: 6, Quarters: 18 } as const
type Scale = keyof typeof scales
const atOnce = 200

export function Timeline({ act, base, table, view, rows, mayEdit, open }: ViewProps): ReactNode {
  const [scale, setScale] = useState<Scale>('Months'),
    [from, setFrom] = useState(() => addMonths(today(), -1)),
    [count, setCount] = useState(atOnce),
    [drag, setDrag] = useState<{ readonly row: string; readonly x: number; readonly days: number }>()
  /** The browser sends a click after a drag too. */
  const dragged = useRef(false)
  const start = view.start === undefined ? undefined : table.fields[view.start],
    end = view.end === undefined ? undefined : table.fields[view.end]
  if (start === undefined) return <p className="ao-empty">A timeline needs a date field. Add one, and pick it above.</p>
  const wide = scales[scale],
    to = addMonths(from, shownMonths[scale]),
    days = to - from,
    now = today()
  const placed = rows.flatMap((row) => {
    const first = dayIn(base, table, row, start)
    if (first === undefined) return []
    return [{ row, first, last: Math.max(first, dayIn(base, table, row, end) ?? first) }]
  })
  const mayMove = mayEdit && start.kind === 'date' && (end === undefined || end.kind === 'date')
  const move = (row: Row, by: number, first: number) => {
    const last = dayIn(base, table, row, end)
    const values = {
      [start.id]: moved(row.values[start.id], first + by),
      ...(end === undefined || last === undefined ? {} : { [end.id]: moved(row.values[end.id], last + by) }),
    }
    act([{ edit: 'setValues', table: table.id, records: [{ id: row.id, values }] }], 'Move in time')
  }
  const months: number[] = []
  for (let month = monthStart(from); month < to; month = addMonths(month, 1)) months.push(month)
  const mondays =
    scale === 'Quarters' ? [] : Array.from({ length: days }, (_, at) => from + at).filter((day) => weekday(day) === 0)
  return (
    <div className="at-timeline">
      <div className="ao-row at-calendar-head">
        <span className="ao-quiet">
          {placed.length === rows.length ? `${rows.length} records` : `${rows.length - placed.length} without a date`}
        </span>
        {(Object.keys(scales) as Scale[]).map((one) => (
          <Press key={one} says={one} on={one === scale} onPress={() => setScale(one)} />
        ))}
        <Press says="Today" onPress={() => setFrom(addMonths(today(), scale === 'Quarters' ? -3 : -1))} />
        <IconPress
          icon="left"
          says="Earlier"
          onPress={() => setFrom(addMonths(from, scale === 'Quarters' ? -3 : -1))}
        />
        <IconPress icon="right" says="Later" onPress={() => setFrom(addMonths(from, scale === 'Quarters' ? 3 : 1))} />
      </div>
      <div className="at-scroll">
        <div className="at-time" style={{ width: 200 + days * wide }}>
          <div className="at-time-head">
            {months.map((month) => (
              <span key={month} style={{ left: 200 + (month - from) * wide }}>
                {said(
                  month,
                  scale === 'Quarters' ? { month: 'short', year: '2-digit' } : { month: 'long', year: 'numeric' },
                )}
              </span>
            ))}
            {mondays.map((day) => (
              <span key={day} className="at-monday" style={{ left: 200 + (day - from) * wide }}>
                {said(day, { day: 'numeric' })}
              </span>
            ))}
          </div>
          {months.map((month) => (
            <i key={month} className="at-time-line" style={{ left: 200 + (month - from) * wide }} />
          ))}
          {now < from || now >= to ? null : (
            <i className="at-time-now" style={{ left: 200 + (now - from + 0.5) * wide }} />
          )}
          {placed.slice(0, count).map(({ row, first, last }) => {
            const by = drag?.row === row.id ? drag.days : 0,
              left = Math.max(first + by, from),
              right = Math.min(last + by + 1, to),
              name = nameOf(base, table, row.id)
            return (
              <div key={row.id} className="at-time-row">
                <button type="button" className="at-time-name at-cut" onClick={() => open(row.id)}>
                  {name}
                </button>
                {right <= left ? null : (
                  <button
                    type="button"
                    className="at-bar"
                    aria-label={`${name}, ${said(first, { dateStyle: 'medium' })} to ${said(last, { dateStyle: 'medium' })}`}
                    title={`${said(first + by, { dateStyle: 'medium' })} – ${said(last + by, { dateStyle: 'medium' })}`}
                    style={{ left: 200 + (left - from) * wide, width: Math.max(6, (right - left) * wide - 2) }}
                    onPointerDown={(event) => {
                      if (!mayMove || event.button !== 0) return
                      event.currentTarget.setPointerCapture(event.pointerId)
                      setDrag({ row: row.id, x: event.clientX, days: 0 })
                    }}
                    onPointerMove={(event) => {
                      if (drag?.row === row.id) setDrag({ ...drag, days: Math.round((event.clientX - drag.x) / wide) })
                    }}
                    onPointerUp={() => {
                      dragged.current = drag !== undefined && drag.days !== 0
                      if (drag !== undefined && drag.days !== 0) move(row, drag.days, first)
                      setDrag(undefined)
                    }}
                    onPointerCancel={() => setDrag(undefined)}
                    onClick={(event) => {
                      // A click without a drag, or the Enter key.
                      if (!dragged.current || event.detail === 0) open(row.id)
                      dragged.current = false
                    }}
                  >
                    {(right - left) * wide > 60 ? name : null}
                  </button>
                )}
              </div>
            )
          })}
          {placed.length <= count ? null : (
            <Press says={`Show more (${placed.length - count})`} onPress={() => setCount(count + atOnce)} />
          )}
        </div>
      </div>
    </div>
  )
}
