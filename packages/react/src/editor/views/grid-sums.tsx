// biome-ignore-all lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell.
import {
  type Base,
  type Field,
  type Row,
  type SummaryKind,
  summariesFor,
  summaryIn,
  summaryOf,
  summaryText,
  type Table,
  type View,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import type { Act } from '../../cells/input.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { language, say } from '../../words/say.ts'
import { changeView } from '../fields.ts'

const names = (): Readonly<Record<SummaryKind, string>> => ({
  empty: say('Empty'),
  filled: say('Filled'),
  unique: say('Unique'),
  percentEmpty: say('Percent empty'),
  percentFilled: say('Percent filled'),
  percentUnique: say('Percent unique'),
  sum: say('Sum'),
  average: say('Average'),
  median: say('Median'),
  min: say('Min'),
  max: say('Max'),
  range: say('Range'),
  deviation: say('Standard deviation'),
  earliest: say('Earliest'),
  latest: say('Latest'),
  checked: say('Checked'),
  unchecked: say('Unchecked'),
  percentChecked: say('Percent checked'),
})
function shownOf(base: Base, table: Table, rows: readonly Row[], field: Field, kind: SummaryKind): string {
  const value = summaryOf(base, table, rows, field, kind)
  // Its cells show the time where the person is, so this does too.
  return field.kind === 'madeAt' && typeof value === 'string'
    ? new Date(value).toLocaleDateString(language(), { dateStyle: 'medium' })
    : summaryText(base, table, field, kind, value) || '–'
}
interface Summed {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
  readonly field: Field
}
/** What the records of a group come to in one column. */
export function GroupSum({ base, table, view, rows, field }: Summed): ReactNode {
  const kind = summaryIn(base, table, view, field)
  return kind === undefined ? null : (
    <span className="at-sum" title={say('{summary} of {field}', { summary: names()[kind], field: field.name })}>
      <span className="ao-quiet">{names()[kind]}</span> {shownOf(base, table, rows, field, kind)}
    </span>
  )
}
/** What the whole column comes to, and the list to choose that from. */
export function ColumnSum({
  act,
  base,
  table,
  view,
  rows,
  field,
  mayArrange,
}: Summed & { readonly act: Act; readonly mayArrange: boolean }): ReactNode {
  const kind = summaryIn(base, table, view, field)
  if (!mayArrange) return <GroupSum base={base} table={table} view={view} rows={rows} field={field} />
  const says = kind === undefined ? say('Summary') : `${names()[kind]} ${shownOf(base, table, rows, field, kind)}`
  return (
    <PopupPress says={says} label={`${says}, ${field.name}`} on={kind !== undefined}>
      {(close) => (
        <div className="at-menu">
          {[undefined, ...summariesFor(base, table, field)].map((one) => (
            <button
              key={one ?? 'none'}
              type="button"
              className="ao-press at-menu-item"
              aria-pressed={one === kind}
              onClick={() => {
                close()
                act([changeView(table, view, { summaries: { [field.id]: one ?? null } })], 'Change a summary')
              }}
            >
              {one === undefined ? say('None') : names()[one]}
            </button>
          ))}
        </div>
      )}
    </PopupPress>
  )
}
