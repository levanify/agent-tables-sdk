import { colorsIn, groups, nameOf, planOf } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Press } from '../../controls/press.tsx'
import { AddDated } from './add-dated.tsx'
import { dayNumber, piecesOf } from './days.ts'
import type { ViewProps } from './grid.tsx'
import { AxisDays, AxisHead, TimeBar, useAxis } from './time-axis.tsx'
import { useTimeDrag } from './use-time-drag.ts'

const atOnce = 200,
  lineHeight = 28
export function Timeline({ host, act, base, table, view, rows, mayEdit, open }: ViewProps): ReactNode {
  const axis = useAxis(view),
    [count, setCount] = useState(atOnce)
  const { from, to, setFrom } = axis
  const drag = useTimeDrag({
    act,
    say: host.say,
    base,
    table,
    view,
    rows,
    mayEdit,
    moved: ({ start, end }) => {
      const day = dayNumber(start ?? end ?? '')
      if (day < from || day >= to) setFrom(day)
    },
  })
  const colorOf = colorsIn(base, table, view)
  const start = table.fields[view.start ?? ''],
    by = table.fields[view.group ?? '']
  if (start === undefined) return <p className="ao-empty">A timeline needs a date field. Add one, and pick it above.</p>
  const { tasks } = planOf(base, table, view, drag.rows),
    byRow = new Map(tasks.map((task) => [task.row.id, task])),
    name = (id: string) => nameOf(base, table, id)
  const lanes =
    by === undefined
      ? []
      : groups(base, table, rows, by).map((group) => {
          const own = group.rows.flatMap(({ id }) => byRow.get(id) ?? []),
            pieces = piecesOf(own, from, to - 1)
          return { ...group, own, pieces, lines: pieces.reduce((most, { line }) => Math.max(most, line + 1), 1) }
        })
  return (
    <div className="at-timeline" data-screen>
      <AxisHead axis={axis}>
        <span className="ao-quiet">
          {tasks.length === rows.length ? `${rows.length} records` : `${rows.length - tasks.length} without a date`}
        </span>
      </AxisHead>
      <div className="at-scroll">
        <div className="at-time" style={{ width: axis.width }}>
          <AxisDays axis={axis} />
          {by === undefined
            ? tasks.slice(0, count).map(({ row, first, last }) => (
                <div key={row.id} className="at-time-row">
                  <button type="button" className="at-time-name at-cut" onClick={() => open(row.id)}>
                    {name(row.id)}
                  </button>
                  <TimeBar
                    axis={axis}
                    drag={drag}
                    row={row}
                    name={name(row.id)}
                    color={colorOf(row)}
                    first={first}
                    last={last}
                    open={open}
                  />
                </div>
              ))
            : lanes.map((lane) => (
                <section
                  key={lane.key}
                  className="at-time-lane"
                  aria-label={lane.name === '' ? `No ${by.name}` : lane.name}
                  style={{ height: lane.lines * lineHeight + 10 }}
                >
                  <span className="at-time-name">
                    <span className="at-cut">{lane.name === '' ? `No ${by.name}` : lane.name}</span>
                    <span className="ao-quiet">{lane.own.length}</span>
                  </span>
                  {lane.pieces.map(({ item: { row, first, last }, line }) => (
                    <TimeBar
                      key={row.id}
                      axis={axis}
                      drag={drag}
                      row={row}
                      name={name(row.id)}
                      color={colorOf(row)}
                      first={first}
                      last={last}
                      top={line * lineHeight + 5}
                      open={open}
                    />
                  ))}
                </section>
              ))}
          <div className="at-time-foot">
            {by !== undefined || tasks.length <= count ? null : (
              <Press says={`Show more (${tasks.length - count})`} onPress={() => setCount(count + atOnce)} />
            )}
            <AddDated act={act} base={base} table={table} view={view} mayEdit={mayEdit} open={open} />
          </div>
        </div>
      </div>
    </div>
  )
}
