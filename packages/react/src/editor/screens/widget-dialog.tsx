import {
  addsUp,
  type Base,
  type ChartWidget,
  cell,
  type Field,
  fieldsOf,
  howOf,
  inOrder,
  type Measure,
  type Period,
  periods,
  type Table,
  type TextWidget,
  type Widget,
  widgetParts,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { Rules } from '../dialogs/rules.tsx'
import { isDay } from '../fields.ts'

/** A widget that is not finished. Only what its kind has is saved. */
export type Draft = Partial<Omit<ChartWidget, 'kind'> & Omit<TextWidget, 'kind'>> & {
  readonly title: string
  readonly kind: Widget['kind']
  readonly measure: Measure
}
const kindNames: Readonly<Record<Widget['kind'], string>> = {
  number: 'Number',
  bars: 'Bars on their side',
  columns: 'Columns',
  line: 'Line',
  area: 'Area',
  pie: 'Pie',
  donut: 'Ring',
  scatter: 'Scatter',
  pivot: 'Pivot table',
  list: 'List of records',
  text: 'Text',
}
const periodNames: Readonly<Record<Period, string>> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  quarter: 'Quarter',
  year: 'Year',
}
const howNames: Readonly<Record<Measure['how'], string>> = {
  count: 'How many records',
  sum: 'Sum of',
  average: 'Average of',
  min: 'Smallest',
  max: 'Largest',
}
/** Fields that numbers can be taken from. */
const canMeasure = (base: Base, table: Table, field: Field): boolean =>
  field.kind === 'number' ||
  field.kind === 'rating' ||
  field.kind === 'duration' ||
  ((field.kind === 'formula' || howOf(field) !== undefined) &&
    Object.values(table.records)
      .slice(0, 50)
      .some((row) => typeof cell(base, table, row, field) === 'number'))

/** The draft without fields that were deleted, so that they can be chosen again. */
export function draftOf(base: Base, widget: Widget): Draft {
  if (widget.kind === 'text') return { ...widget, measure: { how: 'count' } }
  const table = base.tables[widget.table],
    has = (id: string | undefined): id is string => id !== undefined && table?.fields[id] !== undefined
  const { by, split, x, y, measure, compare, fields, sorts, ...rest } = widget
  return {
    ...rest,
    ...(has(by) ? { by } : {}),
    ...(has(split) ? { split } : {}),
    ...(has(x) ? { x } : {}),
    ...(has(y) ? { y } : {}),
    ...(compare !== undefined && has(compare.field) ? { compare } : {}),
    ...(fields === undefined ? {} : { fields: fields.filter(has) }),
    ...(sorts === undefined ? {} : { sorts: sorts.filter(({ field }) => has(field)) }),
    measure: measure.field === undefined || has(measure.field) ? measure : { how: 'count' },
  }
}
function finished({ id, title, kind, wide = false, place, table, filter, measure, ...parts }: Draft) {
  const kept = Object.fromEntries(
    widgetParts[kind].flatMap((part) => (parts[part] === undefined ? [] : [[part, parts[part]]])),
  )
  return {
    ...(id === undefined ? {} : { id }),
    title,
    kind,
    wide,
    ...(place === undefined ? {} : { place }),
    ...(kind === 'text' ? {} : { table, measure, ...(filter === undefined ? {} : { filter }) }),
    ...kept,
  }
}
export type FinishedWidget = ReturnType<typeof finished>

export function WidgetDialog({
  base,
  start,
  save,
  close,
}: {
  readonly base: Base
  readonly start: Draft
  readonly save: (widget: FinishedWidget) => boolean
  readonly close: () => void
}): ReactNode {
  const [draft, setDraft] = useState(start),
    [problem, setProblem] = useState<string>()
  const { kind, measure } = draft,
    table = draft.table === undefined ? undefined : base.tables[draft.table],
    parts: readonly string[] = widgetParts[kind],
    isDate = (id: string | undefined) => {
      const field = id === undefined ? undefined : table?.fields[id]
      return field !== undefined && isDay(field)
    }
  const change = (next: Partial<Draft>) => setDraft({ ...draft, ...next })
  /** Sets a part, or takes it away. */
  const set = <Part extends keyof Draft>(part: Part, value: Draft[Part] | undefined) => {
    const { [part]: _was, ...rest } = draft
    setDraft((value === undefined ? rest : { ...rest, [part]: value }) as Draft)
  }
  const mayStack = draft.split !== undefined && addsUp(measure)
  const finish = () => {
    if (draft.title.trim() === '' && kind !== 'text') return setProblem('Give it a title')
    if (kind !== 'text' && table === undefined) return setProblem('Choose a table')
    if (parts.includes('by') && draft.by === undefined) return setProblem('Choose the field to split by')
    if (parts.includes('x') && (draft.x === undefined || draft.y === undefined))
      return setProblem('Choose the two fields that place each record')
    if (draft.split !== undefined && draft.split === draft.by)
      return setProblem('Choose two different fields to split by')
    if (measure.how !== 'count' && measure.field === undefined) return setProblem('Choose the field to add up')
    if (kind === 'area' && draft.split !== undefined && !addsUp(measure))
      return setProblem('Only counts and sums can stand on top of each other. Use lines for this')
    const { stacked, every, ...rest } = draft
    const done = finished({
      ...rest,
      ...(stacked === true && mayStack ? { stacked } : {}),
      ...(every !== undefined && (isDate(draft.by) || isDate(draft.split)) ? { every } : {}),
      ...(kind === 'scatter' || kind === 'list' ? { measure: { how: 'count' } } : {}),
    })
    return save(done) ? close() : setProblem('This could not be saved')
  }
  return (
    <Dialog
      title={start.id === undefined ? 'Add to the dashboard' : 'Change'}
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
        <Choose
          says="Shown as"
          value={kind}
          options={Object.entries(kindNames)}
          change={(next) => next !== undefined && change({ kind: next as Widget['kind'] })}
        />
        {kind === 'text' ? null : (
          <Choose
            says="Records of"
            value={draft.table}
            options={inOrder(base.tables).map(({ id, name }) => [id, name])}
            change={(next) => {
              const { id, title, wide, place } = draft
              setDraft({
                title,
                kind,
                measure: { how: 'count' },
                ...(id === undefined ? {} : { id }),
                ...(wide === undefined ? {} : { wide }),
                ...(place === undefined ? {} : { place }),
                ...(next === undefined ? {} : { table: next }),
              })
            }}
          />
        )}
      </div>
      {kind === 'text' ? (
        <label className="ao-field">
          Text, in Markdown
          <textarea
            className="ao-input"
            rows={10}
            maxLength={20_000}
            value={draft.text ?? ''}
            onChange={(event) => change({ text: event.currentTarget.value })}
          />
        </label>
      ) : table === undefined ? null : (
        <>
          {kind === 'scatter' || kind === 'list' ? null : (
            <MeasureInput base={base} table={table} measure={measure} change={(next) => change({ measure: next })} />
          )}
          {!parts.includes('x') ? null : (
            <div className="ao-pair">
              <ChooseField
                says="Across"
                table={table}
                value={draft.x}
                fits={(field) => isDay(field) || canMeasure(base, table, field)}
                change={(x) => set('x', x)}
              />
              <ChooseField
                says="Up"
                table={table}
                value={draft.y}
                fits={(field) => canMeasure(base, table, field)}
                change={(y) => set('y', y)}
              />
            </div>
          )}
          <div className="ao-pair">
            {!parts.includes('by') ? null : (
              <ChooseField
                says={kind === 'line' || kind === 'area' ? 'Along' : kind === 'pivot' ? 'A row for each' : 'Split by'}
                table={table}
                value={draft.by}
                fits={(field) =>
                  (kind !== 'line' && kind !== 'area') ||
                  isDay(field) ||
                  field.kind === 'number' ||
                  field.kind === 'choice'
                }
                change={(by) => set('by', by)}
              />
            )}
            {!parts.includes('split') ? null : (
              <ChooseField
                says={
                  kind === 'pivot' ? 'A column for each' : kind === 'scatter' ? 'Color and shape by' : 'And then by'
                }
                table={table}
                value={draft.split}
                none="Nothing"
                fits={(field) => field.id !== draft.by}
                change={(split) => set('split', split)}
              />
            )}
          </div>
          {!parts.includes('stacked') || !mayStack ? null : (
            <Choose
              says="The parts of one bar"
              value={draft.stacked === true ? 'on' : 'beside'}
              options={[
                ['beside', 'Side by side'],
                ['on', 'On top of each other'],
              ]}
              change={(next) => change({ stacked: next === 'on' })}
            />
          )}
          <div className="ao-pair">
            {!parts.includes('every') || !(isDate(draft.by) || isDate(draft.split)) ? null : (
              <Choose
                says="Take dates together by"
                value={draft.every ?? 'day'}
                options={Object.entries(periodNames)}
                change={(next) => change({ every: next as Period })}
              />
            )}
            {!parts.includes('sort') ? null : (
              <Choose
                says="Order"
                value={draft.sort}
                none="By itself"
                options={[
                  ['given', 'As the options or dates are'],
                  ['largest', 'Largest first'],
                  ['smallest', 'Smallest first'],
                ]}
                change={(next) => set('sort', next as Draft['sort'])}
              />
            )}
            {!parts.includes('top') ? null : (
              <NumberInput
                says="Only the first"
                value={draft.top}
                change={(top) =>
                  set('top', top === undefined ? undefined : Math.min(200, Math.max(1, Math.round(top))))
                }
              />
            )}
          </div>
          {!parts.includes('target') ? null : (
            <>
              <NumberInput says="Target" value={draft.target} change={(target) => set('target', target)} />
              <div className="ao-pair">
                <ChooseField
                  says="Only the current period of"
                  table={table}
                  value={draft.compare?.field}
                  none="No period, everything counts"
                  fits={isDay}
                  change={(field) =>
                    set('compare', field === undefined ? undefined : { field, every: draft.compare?.every ?? 'month' })
                  }
                />
                {draft.compare === undefined ? null : (
                  <Choose
                    says="Compared with the one before"
                    value={draft.compare.every}
                    options={periods.map((one) => [one, periodNames[one]])}
                    change={(every) =>
                      draft.compare !== undefined &&
                      set('compare', { field: draft.compare.field, every: every as Period })
                    }
                  />
                )}
              </div>
            </>
          )}
          {!parts.includes('fields') ? null : <ListParts table={table} draft={draft} change={change} />}
          <div className="ao-field">
            Only records that pass
            <Rules base={base} table={table} filter={draft.filter} change={(filter) => change({ filter })} />
          </div>
        </>
      )}
    </Dialog>
  )
}
function ListParts({
  table,
  draft,
  change,
}: {
  readonly table: Table
  readonly draft: Draft
  readonly change: (parts: Partial<Draft>) => void
}): ReactNode {
  const [, ...others] = fieldsOf(table),
    { fields = [], sorts = [] } = draft,
    [first] = sorts
  return (
    <>
      <fieldset className="at-offers">
        <legend>Fields shown</legend>
        <span className="at-ticks">
          {others.map(({ id, name }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={fields.includes(id)}
                onChange={(event) =>
                  change({ fields: event.currentTarget.checked ? [...fields, id] : fields.filter((one) => one !== id) })
                }
              />
              {name}
            </label>
          ))}
        </span>
        {fields.length > 0 ? null : <p className="ao-quiet">The first few are shown until you choose.</p>}
      </fieldset>
      <div className="ao-pair">
        <ChooseField
          says="Sorted by"
          table={table}
          value={first?.field}
          none="The order of the table"
          fits={() => true}
          change={(field) => change({ sorts: field === undefined ? [] : [{ field, down: first?.down ?? false }] })}
        />
        {first === undefined ? null : (
          <Choose
            says="Direction"
            value={first.down ? 'down' : 'up'}
            options={[
              ['up', 'Up: A to Z, small to large'],
              ['down', 'Down: Z to A, large to small'],
            ]}
            change={(next) => change({ sorts: [{ field: first.field, down: next === 'down' }, ...sorts.slice(1)] })}
          />
        )}
      </div>
    </>
  )
}
function Choose({
  says,
  value,
  options,
  none,
  change,
}: {
  readonly says: string
  readonly value: string | undefined
  readonly options: readonly (readonly [id: string, name: string])[]
  /** What it says when nothing is chosen, where that is fine. */
  readonly none?: string
  readonly change: (value: string | undefined) => void
}): ReactNode {
  return (
    <label className="ao-field">
      {says}
      <select
        className="ao-input"
        value={value ?? ''}
        onChange={(event) => change(event.currentTarget.value === '' ? undefined : event.currentTarget.value)}
      >
        {none === undefined && value !== undefined ? null : (
          <option value="" disabled={none === undefined}>
            {none ?? 'Choose'}
          </option>
        )}
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
const ChooseField = ({
  table,
  fits,
  ...rest
}: Omit<Parameters<typeof Choose>[0], 'options'> & {
  readonly table: Table
  readonly fits: (field: Field) => boolean
}): ReactNode => (
  <Choose
    {...rest}
    options={fieldsOf(table)
      .filter((field) => fits(field) || field.id === rest.value)
      .map(({ id, name }) => [id, name])}
  />
)
function NumberInput({
  says,
  value,
  change,
}: {
  readonly says: string
  readonly value: number | undefined
  readonly change: (value: number | undefined) => void
}): ReactNode {
  return (
    <label className="ao-field">
      {says}
      <input
        className="ao-input"
        type="number"
        step="any"
        value={value ?? ''}
        onChange={(event) => {
          const { valueAsNumber } = event.currentTarget
          change(Number.isFinite(valueAsNumber) ? valueAsNumber : undefined)
        }}
      />
    </label>
  )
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
      <Choose
        says="Measure"
        value={measure.how}
        options={Object.entries(howNames)}
        change={(next) => {
          const how = next as Measure['how'],
            field = measure.field ?? fields[0]?.id
          change(how === 'count' || field === undefined ? { how } : { how, field })
        }}
      />
      {measure.how === 'count' ? null : (
        <Choose
          says={fields.length === 0 ? 'Field (this table has no numbers)' : 'Field'}
          value={measure.field}
          options={fields.map(({ id, name }) => [id, name])}
          change={(field) => field !== undefined && change({ ...measure, field })}
        />
      )}
    </div>
  )
}
