import {
  baselineIn,
  cell,
  colorsIn,
  type FieldOf,
  nameOf,
  planOf,
  type Row,
  type Tie,
  wouldLoop,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import { Picker } from '../../cells/picker.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import { say, sayCount } from '../../words/say.ts'
import { inPages } from '../print/paper.ts'
import { AddDated } from './add-dated.tsx'
import { dayNumber } from './days.ts'
import type { ViewProps } from './grid.tsx'
import { SavedPlans } from './saved-plans.tsx'
import { type Axis, AxisDays, AxisHead, TimeBar, useAxis } from './time-axis.tsx'
import { useTimeDrag } from './use-time-drag.ts'

const atOnce = 200,
  rowHeight = 34,
  headHeight = 60
/** A plan: a bar for each record, and an arrow from what has to end first to what waits for it. */
export function Gantt({
  host,
  act,
  base,
  table,
  view,
  rows,
  mayEdit,
  mayArrange,
  open,
  look,
  setLook,
  paper,
}: ViewProps): ReactNode {
  const axis = useAxis({ base, table, view, rows, look, setLook, paper }),
    [count, setCount] = useState(atOnce),
    showsPath = look.showsPath ?? view.critical === true,
    mayWrite = useMayWrite()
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
  if (table.fields[view.start ?? ''] === undefined)
    return <p className="ao-empty">{say('A gantt needs a date field. Add one, and pick it above.')}</p>
  const { tasks, ties } = planOf(base, table, view, drag.rows),
    shown = paper === undefined ? tasks.slice(0, count) : tasks.filter(({ first, last }) => last >= from && first < to),
    // Each page of paper has the days on top again, and the arrows between its own records.
    pages = paper === undefined ? [shown] : inPages(shown, () => rowHeight, paper.room - headHeight),
    after = table.fields[view.after ?? ''],
    plan = baselineIn(table, view),
    colorOf = colorsIn(base, table, view),
    loops = new Set(ties.flatMap(({ from, to, isLoop }) => (isLoop ? [from, to] : []))).size,
    early = ties.filter(({ isLate, isLoop }) => isLate && !isLoop).length
  const wait = (link: FieldOf<'link'>, row: Row, on: readonly string[]) => {
    const now = cell(base, table, row, link),
      had: readonly string[] = Array.isArray(now) ? now : [],
      loop = on.find((id) => !had.includes(id) && wouldLoop(base, table, link, row.id, id))
    if (loop === undefined)
      act(
        [{ edit: 'setValues', table: table.id, records: [{ id: row.id, values: { [link.id]: on } }] }],
        'Change what it waits for',
      )
    else {
      const name = nameOf(base, table, loop)
      host.say(
        loop === row.id
          ? say('{name} already waits for itself, so it could never start', { name })
          : say('{name} already waits for {other}, so neither could ever start', {
              name,
              other: nameOf(base, table, row.id),
            }),
      )
    }
  }
  return (
    <div className="at-timeline" data-screen>
      <AxisHead axis={axis}>
        <span className="ao-quiet">
          {tasks.length === rows.length
            ? sayCount(rows.length, '{count} record', '{count} records')
            : say('{count} without a date', { count: rows.length - tasks.length })}
        </span>
        {loops === 0 ? null : (
          <span className="ao-said" data-kind="bad">
            {sayCount(loops, '{count} record waits for itself', '{count} records wait for each other')}
          </span>
        )}
        {early === 0 ? null : (
          <span className="ao-said" data-kind="warn">
            {sayCount(early, '{count} starts too early', '{count} start too early')}
          </span>
        )}
        {ties.length === 0 ? null : (
          <Press
            says={say('Critical path')}
            on={showsPath}
            onPress={() => setLook({ ...look, showsPath: !showsPath })}
          />
        )}
        {mayArrange ? <SavedPlans act={act} table={table} view={view} /> : null}
        <output className="ao-quiet">{drag.note}</output>
      </AxisHead>
      <div className="at-scroll">
        {pages.length > 0 ? null : <p className="ao-empty">{say('No record has a date in this time.')}</p>}
        {pages.map((page, at) => (
          <div key={at} className="at-time" style={{ width: axis.width }}>
            <AxisDays axis={axis} hasWeekends />
            <div className="at-time-rows">
              <Arrows axis={axis} ties={ties} tasks={page} showsPath={showsPath} />
              {page.map(({ row, first, last, isMilestone, isCritical, done }) => {
                const name = nameOf(base, table, row.id),
                  was = plan?.days[row.id]?.map(dayNumber)
                const planned =
                  was?.[0] === undefined || was[1] === undefined ? undefined : { first: was[0], last: was[1] }
                return (
                  <div key={row.id} className="at-time-row">
                    <span className="at-time-name">
                      <button type="button" className="ao-press at-cut" onClick={() => open(row.id)}>
                        {name}
                      </button>
                      {after?.kind !== 'link' || !mayWrite(table, after) ? null : (
                        <PopupPress icon="link" says={say('What {name} waits for', { name })} shown={false}>
                          {(close) => (
                            <>
                              <span className="ao-quiet">{say('{name} starts after', { name })}</span>
                              <Picker
                                base={base}
                                field={after}
                                value={cell(base, table, table.records[row.id] ?? row, after)}
                                pick={(ids) => wait(after, row, ids)}
                                done={close}
                              />
                            </>
                          )}
                        </PopupPress>
                      )}
                    </span>
                    <TimeBar
                      axis={axis}
                      drag={drag}
                      row={row}
                      name={name}
                      color={colorOf(row)}
                      first={first}
                      last={last}
                      isMilestone={isMilestone}
                      isCritical={showsPath && isCritical}
                      done={done}
                      planned={planned}
                      open={open}
                    />
                  </div>
                )
              })}
            </div>
            {paper !== undefined ? null : (
              <div className="at-time-foot">
                {tasks.length <= count ? null : (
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
/** The names of the bars say who waits for whom only by their arrows, so the popup of each row says it in words. */
function Arrows({
  axis,
  ties,
  tasks,
  showsPath,
}: {
  readonly axis: Axis
  readonly ties: readonly Tie[]
  readonly tasks: ReturnType<typeof planOf>['tasks']
  readonly showsPath: boolean
}): ReactNode {
  const places = new Map(tasks.map((task, line) => [task.row.id, { task, y: line * rowHeight + rowHeight / 2 }]))
  return (
    <svg className="at-arrows" width={axis.width} height={tasks.length * rowHeight} aria-hidden="true">
      {ties.map(({ from, to, isLoop, isLate }) => {
        const a = places.get(from),
          b = places.get(to)
        if (a === undefined || b === undefined || a === b) return null
        const x = a.task.isMilestone ? axis.at(a.task.first + 0.5) + 9 : axis.at(a.task.last + 1) - 2,
          end = b.task.isMilestone ? axis.at(b.task.first + 0.5) - 9 : axis.at(b.task.first),
          // Between the two rows there is room to go back, when the second bar starts too early.
          middle = b.y > a.y ? b.y - rowHeight / 2 : b.y + rowHeight / 2
        const line =
          end - x >= 14 ? `M${x} ${a.y}h7V${b.y}H${end - 5}` : `M${x} ${a.y}h7V${middle}H${end - 10}V${b.y}H${end - 5}`
        const isOnPath = showsPath && a.task.isCritical && b.task.isCritical && !isLoop
        return (
          <g key={`${from} ${to}`} data-kind={isLoop ? 'loop' : isLate ? 'late' : isOnPath ? 'critical' : undefined}>
            <path d={line} />
            <path className="at-arrow-head" d={`M${end - 6} ${b.y - 4}l6 4-6 4z`} />
          </g>
        )
      })}
    </svg>
  )
}
