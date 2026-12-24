import {
  type Base,
  type ChartWidget,
  lostInChart,
  partsOfChart,
  type Row,
  type Table,
  type ViewChart,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { changeView } from '../fields.ts'
import { ChartOf } from '../screens/chart.tsx'
import { type ChartDraft, ChartParts, Choose, chartDraft, chartOfDraft, missingIn } from '../screens/chart-fields.tsx'
import { kindNames } from '../screens/names.ts'
import { RecordsDialog } from '../screens/record-list.tsx'
import type { ViewProps } from './grid.tsx'

const kinds = (Object.keys(kindNames()) as (keyof ReturnType<typeof kindNames>)[]).filter(
  (kind): kind is ViewChart['kind'] => kind in partsOfChart,
)
/** One chart of the records of a view. */
export function ChartView({ host, act, base, table, view, rows, mayArrange, open, paper }: ViewProps): ReactNode {
  const [asNumbers, showNumbers] = useState(false),
    [isSetting, setSetting] = useState(false),
    [shown, show] = useState<{ readonly title: string; readonly rows: readonly Row[] }>()
  const { chart } = view,
    lost = chart === undefined ? say('This view has no chart yet.') : lostInChart(table, chart),
    maySet = mayArrange && view.locked !== true,
    // Visitors have only what the chart draws with, so there are no records to look at.
    mayOpen = host.visits === undefined,
    hasNumbers = chart !== undefined && !['number', 'gauge', 'pivot'].includes(chart.kind)
  const openRecord = (of: string, record: string) => open(record, of)
  return (
    <div className="at-scroll at-chart-view">
      {paper !== undefined ? null : (
        <div className="ao-row">
          <h3 className="at-cut">{chart === undefined ? '' : kindNames()[chart.kind]}</h3>
          {!hasNumbers || lost !== undefined ? null : (
            <Press
              icon={asNumbers ? 'chart' : 'table'}
              says={asNumbers ? say('Show the chart') : say('Show the numbers')}
              onPress={() => showNumbers(!asNumbers)}
            />
          )}
          {maySet ? <Press icon="settings" says={say('Set up the chart')} onPress={() => setSetting(true)} /> : null}
        </div>
      )}
      {chart === undefined || lost !== undefined ? (
        <p className="ao-empty">
          {lost}
          {maySet ? ` ${say('Set it up to choose what it shows.')}` : ''}
        </p>
      ) : (
        <ChartOf
          base={base}
          table={table}
          widget={{ ...chart, id: view.id, title: view.name, wide: true, table: table.id } as ChartWidget}
          rows={rows}
          asNumbers={asNumbers}
          open={mayOpen ? (title, of) => show({ title, rows: of }) : undefined}
          openRecord={mayOpen ? openRecord : undefined}
        />
      )}
      {!isSetting ? null : (
        <ChartDialog
          base={base}
          table={table}
          start={chart ?? { kind: 'bars', measure: { how: 'count' } }}
          close={() => setSetting(false)}
          save={(next) => act([changeView(table, view, { chart: next })], 'Set up a chart')}
        />
      )}
      {shown === undefined ? null : (
        <RecordsDialog {...shown} base={base} table={table} open={openRecord} close={() => show(undefined)} />
      )}
    </div>
  )
}
function ChartDialog({
  base,
  table,
  start: { kind, ...start },
  save,
  close,
}: {
  readonly base: Base
  readonly table: Table
  readonly start: ViewChart
  readonly save: (chart: ViewChart) => boolean
  readonly close: () => void
}): ReactNode {
  const [draft, setDraft] = useState<ChartDraft>({ kind, ...chartDraft(table, start) }),
    [problem, setProblem] = useState<string>()
  return (
    <Dialog
      title={say('Set up the chart')}
      close={close}
      problem={problem}
      wide
      done={() => {
        const missing = missingIn(draft)
        if (missing !== undefined) return setProblem(missing)
        return save({ kind: draft.kind, ...chartOfDraft(table, draft) })
          ? close()
          : setProblem(say('This could not be saved'))
      }}
    >
      <Choose
        says={say('Shown as')}
        value={draft.kind}
        options={kinds.map((one) => [one, kindNames()[one]])}
        change={(next) => next !== undefined && setDraft({ ...draft, kind: next as ViewChart['kind'] })}
      />
      <ChartParts
        base={base}
        table={table}
        draft={draft}
        set={(part, value) => {
          const { [part]: _was, ...rest } = draft
          setDraft((value === undefined ? rest : { ...rest, [part]: value }) as ChartDraft)
        }}
      />
      <span className="ao-quiet">{say('It draws the records that pass the filter of this view.')}</span>
    </Dialog>
  )
}
