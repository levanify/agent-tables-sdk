import { nameOf, type Row } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { startValues } from '../fields.ts'
import { allowDrop, dropped, startDrag } from './card.tsx'
import { addMonths, dayIn, dayText, monthStart, moved, said, today, weekday } from './days.ts'
import type { ViewProps } from './grid.tsx'

const mostInDay = 6
export function Calendar({ act, base, table, view, rows, mayEdit, open }: ViewProps): ReactNode {
  const [month, setMonth] = useState(() => monthStart(today())),
    [full, setFull] = useState<number>()
  const field = view.start === undefined ? undefined : table.fields[view.start]
  if (field === undefined) return <p className="ao-empty">A calendar needs a date field. Add one, and pick it above.</p>
  const mayMove = mayEdit && field.kind === 'date'
  const byDay = new Map<number, Row[]>()
  let undated = 0
  for (const row of rows) {
    const day = dayIn(base, table, row, field)
    if (day === undefined) undated++
    else byDay.set(day, [...(byDay.get(day) ?? []), row])
  }
  const first = month - weekday(month),
    next = addMonths(month, 1),
    weeks = Math.ceil((next - first) / 7),
    now = today()
  const add = (day: number) => {
    const id = `r_${newId()}`,
      values = { ...startValues(table, view), [field.id]: dayText(day) }
    if (act([{ edit: 'addRecords', table: table.id, records: [{ id, values }] }], 'Add a record')) open(id)
  }
  return (
    <div className="at-calendar">
      <div className="ao-row at-calendar-head">
        <b>{said(month, { month: 'long', year: 'numeric' })}</b>
        {undated === 0 ? null : <span className="ao-quiet">{undated} without a date</span>}
        <Press says="Today" onPress={() => setMonth(monthStart(today()))} />
        <IconPress icon="left" says="Month before" onPress={() => setMonth(addMonths(month, -1))} />
        <IconPress icon="right" says="Month after" onPress={() => setMonth(next)} />
      </div>
      <div className="at-month" style={{ gridTemplateRows: `auto repeat(${weeks}, minmax(96px, 1fr))` }}>
        {[0, 1, 2, 3, 4, 5, 6].map((day) => (
          <span key={day} className="at-weekday">
            {said(first + day, { weekday: 'short' })}
          </span>
        ))}
        {Array.from({ length: weeks * 7 }, (_, index) => {
          const day = first + index,
            all = byDay.get(day) ?? [],
            shown = full === day ? all : all.slice(0, mostInDay)
          return (
            <div
              key={day}
              className="at-day"
              data-out={day < month || day >= next}
              data-today={day === now}
              onDragOver={mayMove ? allowDrop : undefined}
              onDrop={(event) => {
                const id = dropped(event)
                if (id === undefined) return
                const to = moved(table.records[id]?.values[field.id], day)
                act(
                  [{ edit: 'setValues', table: table.id, records: [{ id, values: { [field.id]: to } }] }],
                  'Move to another day',
                )
              }}
            >
              <span className="at-day-head">
                <time dateTime={dayText(day)}>{said(day, { day: 'numeric' })}</time>
                {mayMove ? (
                  <IconPress
                    icon="plus"
                    says={`Add on ${said(day, { day: 'numeric', month: 'long' })}`}
                    onPress={() => add(day)}
                  />
                ) : null}
              </span>
              {shown.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="at-event"
                  draggable={mayMove}
                  onDragStart={(event) => startDrag(event, row.id)}
                  onClick={() => open(row.id)}
                >
                  {nameOf(base, table, row.id)}
                </button>
              ))}
              {all.length <= shown.length ? null : (
                <Press says={`${all.length - shown.length} more`} onPress={() => setFull(day)} />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
