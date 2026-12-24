import { colorsIn, type Field, groups, nameOf, planOf } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Press } from '../../controls/press.tsx'
import { say, sayCount } from '../../words/say.ts'
import { inPages } from '../print/paper.ts'
import { AddDated } from './add-dated.tsx'
import { dayNumber, piecesOf } from './days.ts'
import type { ViewProps } from './grid.tsx'
import { AxisDays, AxisHead, TimeBar, useAxis } from './time-axis.tsx'
import { useTimeDrag } from './use-time-drag.ts'

const atOnce = 200,
  lineHeight = 28,
  rowHeight = 34,
  headHeight = 60
export function Timeline({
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
  const axis = useAxis({ base, table, view, rows, look, setLook, paper }),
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
  if (start === undefined)
    return <p className="ao-empty">{say('A timeline needs a date field. Add one, and pick it above.')}</p>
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
  const inRange = ({ first, last }: { readonly first: number; readonly last: number }) => last >= from && first < to
  const rowOf = ({ row, first, last }: (typeof tasks)[number]) => (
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
  )
  const laneHeight = ({ lines }: (typeof lanes)[number]) => lines * lineHeight + 10
  const laneOf = (field: Field) => (lane: (typeof lanes)[number]) => {
    const says = lane.name === '' ? say('No {name}', { name: field.name }) : lane.name
    return (
      <section key={lane.key} className="at-time-lane" aria-label={says} style={{ height: laneHeight(lane) }}>
        <span className="at-time-name">
          <span className="at-cut">{says}</span>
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
    )
  }
  // Each page of paper has the days on top again.
  const room = (paper?.room ?? 0) - headHeight,
    pages: readonly ReactNode[] =
      by === undefined
        ? paper === undefined
          ? [tasks.slice(0, count).map(rowOf)]
          : inPages(tasks.filter(inRange), () => rowHeight, room).map((page) => page.map(rowOf))
        : paper === undefined
          ? [lanes.map(laneOf(by))]
          : inPages(
              lanes.filter(({ pieces }) => pieces.length > 0),
              laneHeight,
              room,
            ).map((page) => page.map(laneOf(by)))
  return (
    <div className="at-timeline" data-screen>
      <AxisHead axis={axis}>
        <span className="ao-quiet">
          {tasks.length === rows.length
            ? sayCount(rows.length, '{count} record', '{count} records')
            : say('{count} without a date', { count: rows.length - tasks.length })}
        </span>
      </AxisHead>
      <div className="at-scroll">
        {pages.length > 0 ? null : <p className="ao-empty">{say('No record has a date in this time.')}</p>}
        {pages.map((page, at) => (
          <div key={at} className="at-time" style={{ width: axis.width }}>
            <AxisDays axis={axis} />
            {page}
            {paper !== undefined ? null : (
              <div className="at-time-foot">
                {by !== undefined || tasks.length <= count ? null : (
                  <Press
                    says={say('Show more ({count})', { count: tasks.length - count })}
                    onPress={() => setCount(count + atOnce)}
                  />
                )}
                <AddDated act={act} base={base} table={table} view={view} mayEdit={mayEdit} open={open} />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
