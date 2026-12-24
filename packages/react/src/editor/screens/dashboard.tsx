import {
  atLeast,
  type Base,
  type Dashboard,
  fieldsOf,
  inOrder,
  type Measure,
  type Table,
  type Widget,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import type { BaseView } from '../../host.ts'
import { Rules } from '../dialogs/rules.tsx'
import { isDay } from '../fields.ts'
import { Chart, canMeasure, Numbers, pointsOf } from './chart.tsx'

type Draft = Omit<Widget, 'id'> & { readonly id?: string }
const kindNames: Readonly<Record<Widget['kind'], string>> = {
  number: 'Number',
  bars: 'Bars',
  line: 'Line',
  pie: 'Ring',
}

export function DashboardScreen({
  act,
  now: { base, role },
  dashboard,
}: {
  readonly act: Act
  readonly now: BaseView
  readonly dashboard: Dashboard
}): ReactNode {
  const [editing, edit] = useState<Draft>(),
    [asNumbers, showNumbers] = useState<readonly string[]>([])
  const mayEdit = atLeast(role, 'editor'),
    { widgets } = dashboard,
    [table] = inOrder(base.tables)
  const save = (next: readonly Draft[], says: string) =>
    act([{ edit: 'changeDashboard', dashboard: dashboard.id, widgets: next }], says)
  return (
    <div className="at-scroll">
      <div className="at-dashboard">
        {widgets.map((widget, at) => {
          const of = base.tables[widget.table],
            isNumbers = asNumbers.includes(widget.id)
          return (
            <section
              key={widget.id}
              className="at-widget"
              data-wide={widget.wide}
              data-kind={widget.kind}
              aria-label={widget.title}
            >
              <header>
                <h3 className="at-cut">{widget.title}</h3>
                <PopupPress icon="more" says={`Menu of ${widget.title}`} shown={false}>
                  {(close) => {
                    const run = (work: () => void) => () => {
                      close()
                      work()
                    }
                    const move = (to: number) =>
                      run(() => {
                        const next = [...widgets]
                        next.splice(to, 0, ...next.splice(at, 1))
                        save(next, 'Move a chart')
                      })
                    return (
                      <div className="at-menu">
                        {widget.kind === 'number' ? null : (
                          <MenuItem
                            icon={isNumbers ? 'chart' : 'table'}
                            says={isNumbers ? 'Show the chart' : 'Show the numbers'}
                            onPress={run(() =>
                              showNumbers(
                                isNumbers ? asNumbers.filter((id) => id !== widget.id) : [...asNumbers, widget.id],
                              ),
                            )}
                          />
                        )}
                        {!mayEdit ? null : (
                          <>
                            <MenuItem icon="settings" says="Change" onPress={run(() => edit(widget))} />
                            <MenuItem icon="left" says="Move back" off={at === 0} onPress={move(at - 1)} />
                            <MenuItem
                              icon="right"
                              says="Move on"
                              off={at === widgets.length - 1}
                              onPress={move(at + 1)}
                            />
                            <MenuItem
                              icon="bin"
                              says="Remove"
                              onPress={run(() =>
                                save(
                                  widgets.filter((one) => one !== widget),
                                  'Remove a chart',
                                ),
                              )}
                            />
                          </>
                        )}
                      </div>
                    )
                  }}
                </PopupPress>
              </header>
              {of === undefined ? (
                <p className="ao-empty">The table of this chart is gone.</p>
              ) : isNumbers ? (
                <Numbers points={pointsOf(base, of, widget).points} />
              ) : (
                <Chart base={base} table={of} widget={widget} />
              )}
            </section>
          )
        })}
        {!mayEdit || table === undefined ? null : (
          <button
            type="button"
            className="ao-drop-files at-new-widget"
            onClick={() =>
              edit({ title: `${table.name}`, kind: 'number', table: table.id, measure: { how: 'count' }, wide: false })
            }
          >
            <b>Add a number or chart</b>
          </button>
        )}
      </div>
      {editing === undefined ? null : (
        <WidgetDialog
          base={base}
          start={editing}
          close={() => edit(undefined)}
          save={(next) =>
            save(
              next.id === undefined ? [...widgets, next] : widgets.map((one) => (one.id === next.id ? next : one)),
              next.id === undefined ? 'Add a chart' : 'Change a chart',
            )
          }
        />
      )}
    </div>
  )
}
function WidgetDialog({
  base,
  start,
  save,
  close,
}: {
  readonly base: Base
  readonly start: Draft
  readonly save: (widget: Draft) => boolean
  readonly close: () => void
}): ReactNode {
  const [draft, setDraft] = useState(start),
    [problem, setProblem] = useState<string>()
  const table = base.tables[draft.table]
  const change = (parts: Partial<Draft>) => setDraft({ ...draft, ...parts })
  const finish = () => {
    if (draft.title.trim() === '') return setProblem('Give it a title')
    if (draft.kind !== 'number' && draft.by === undefined) return setProblem('Choose the field to split by')
    if (draft.measure.how !== 'count' && draft.measure.field === undefined)
      return setProblem('Choose the field to add up')
    const { by, ...rest } = draft
    return save(draft.kind === 'number' || by === undefined ? rest : draft) ? close() : undefined
  }
  return (
    <Dialog
      title={start.id === undefined ? 'New number or chart' : 'Change'}
      close={close}
      done={finish}
      problem={problem}
      wide
    >
      <label className="ao-field">
        Title
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={draft.title}
          onChange={(event) => change({ title: event.currentTarget.value })}
        />
      </label>
      <div className="ao-pair">
        <label className="ao-field">
          Shown as
          <select
            className="ao-input"
            value={draft.kind}
            onChange={(event) => change({ kind: event.currentTarget.value as Widget['kind'] })}
          >
            {Object.entries(kindNames).map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="ao-field">
          Records of
          <select
            className="ao-input"
            value={draft.table}
            onChange={(event) => {
              const { by: _by, filter: _filter, ...rest } = draft
              setDraft({ ...rest, table: event.currentTarget.value, measure: { how: 'count' } })
            }}
          >
            {inOrder(base.tables).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {table === undefined ? null : (
        <>
          <MeasureInput base={base} table={table} measure={draft.measure} change={(measure) => change({ measure })} />
          {draft.kind === 'number' ? null : (
            <label className="ao-field">
              {draft.kind === 'line' ? 'Along' : 'Split by'}
              <select
                className="ao-input"
                value={draft.by ?? ''}
                onChange={(event) => change({ by: event.currentTarget.value })}
              >
                <option value="" disabled>
                  Choose a field
                </option>
                {fieldsOf(table)
                  .filter(
                    (field) =>
                      draft.kind !== 'line' || isDay(field) || field.kind === 'number' || field.kind === 'choice',
                  )
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div className="ao-field">
            Only records that pass
            <Rules table={table} filter={draft.filter} change={(filter) => change({ filter })} />
          </div>
          <label className="at-tick">
            <input
              type="checkbox"
              checked={draft.wide}
              onChange={(event) => change({ wide: event.currentTarget.checked })}
            />
            Twice as wide
          </label>
        </>
      )}
    </Dialog>
  )
}
const howNames: Readonly<Record<Measure['how'], string>> = {
  count: 'How many records',
  sum: 'Sum of',
  average: 'Average of',
  min: 'Smallest',
  max: 'Largest',
}
function MeasureInput({
  base,
  table,
  measure,
  change,
}: {
  readonly base: Base
  readonly table: Table
  readonly measure: Measure
  readonly change: (measure: Measure) => void
}): ReactNode {
  const fields = fieldsOf(table).filter((field) => canMeasure(base, table, field) || field.id === measure.field)
  return (
    <div className="ao-pair">
      <label className="ao-field">
        Measure
        <select
          className="ao-input"
          value={measure.how}
          onChange={(event) => {
            const how = event.currentTarget.value as Measure['how'],
              field = measure.field ?? fields[0]?.id
            change(how === 'count' || field === undefined ? { how } : { how, field })
          }}
        >
          {Object.entries(howNames).map(([how, name]) => (
            <option key={how} value={how}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {measure.how === 'count' ? null : (
        <label className="ao-field">
          Field
          <select
            className="ao-input"
            value={measure.field ?? ''}
            onChange={(event) => change({ ...measure, field: event.currentTarget.value })}
          >
            {fields.length > 0 ? null : <option value="">This table has no numbers</option>}
            {fields.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}
