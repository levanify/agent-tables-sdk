import {
  addsUp,
  type Base,
  type ChartWidget,
  cell,
  type Field,
  fieldsOf,
  howOf,
  type Measure,
  type Period,
  partsOfChart,
  periods,
  type Table,
  type ViewChart,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { say } from '../../words/say.ts'
import { isDay } from '../fields.ts'
import { howNames, periodNames } from './names.ts'

/** The settings of a chart while somebody chooses them. Only what its kind has is saved. */
export type ChartDraft = Partial<Omit<ViewChart, 'kind' | 'measure'>> & {
  readonly kind: ViewChart['kind']
  readonly measure: Measure
}
/** Fields that numbers can be taken from. */
export const canMeasure = (base: Base, table: Table, field: Field): boolean =>
  field.kind === 'number' ||
  field.kind === 'rating' ||
  field.kind === 'duration' ||
  ((field.kind === 'formula' || howOf(field) !== undefined) &&
    Object.values(table.records)
      .slice(0, 50)
      .some((row) => typeof cell(base, table, row, field) === 'number'))

/** The parts of a chart without fields that were deleted, so that they can be chosen again. */
export function chartDraft<Chart extends Omit<ViewChart, 'kind'>>(table: Table | undefined, chart: Chart) {
  const has = (id: string | undefined): id is string => id !== undefined && table?.fields[id] !== undefined,
    isFine = (one: Measure) => one.field === undefined || has(one.field)
  const { by, split, x, y, measure, line, compare, ...rest } = chart
  return {
    ...rest,
    ...(has(by) ? { by } : {}),
    ...(has(split) ? { split } : {}),
    ...(has(x) ? { x } : {}),
    ...(has(y) ? { y } : {}),
    ...(line !== undefined && isFine(line) ? { line } : {}),
    ...(compare !== undefined && has(compare.field) ? { compare } : {}),
    measure: isFine(measure) ? measure : ({ how: 'count' } satisfies Measure),
  }
}
const isDate = (table: Table, id: string | undefined): boolean => {
  const field = id === undefined ? undefined : table.fields[id]
  return field !== undefined && isDay(field)
}
/** What a chart cannot do without, in words for who sets it up. */
export function missingIn(draft: ChartDraft): string | undefined {
  const { kind, by, split, x, y, measure, line, target } = draft,
    parts: readonly string[] = partsOfChart[kind]
  if (parts.includes('by') && by === undefined) return say('Choose the field to split by')
  if ((kind === 'heatmap' || kind === 'sankey') && split === undefined) return say('Choose the second field')
  if (parts.includes('x') && (x === undefined || y === undefined))
    return say('Choose the two fields that place each record')
  if (parts.includes('split') && split !== undefined && split === by)
    return say('Choose two different fields to split by')
  if (kind === 'gauge' && target === undefined) return say('Give the target that it is measured against')
  if (kind === 'combined' && line === undefined) return say('Choose what the line shows')
  if (
    [measure, ...(kind === 'combined' && line !== undefined ? [line] : [])].some(
      ({ how, field }) => how !== 'count' && field === undefined,
    )
  )
    return say('Choose the field to add up')
  if (kind === 'area' && split !== undefined && !addsUp(measure))
    return say('Only counts and sums can stand on top of each other. Use lines for this')
  return (kind === 'funnel' || kind === 'treemap' || kind === 'sankey' || kind === 'waterfall') && !addsUp(measure)
    ? say('Only counts and sums add up to a whole. Choose one of those, or another kind')
    : undefined
}
/** The settings to save: only those of its kind, and only where they do something. */
export function chartOfDraft(table: Table, { kind, measure, ...draft }: ChartDraft): Omit<ViewChart, 'kind'> {
  const { stacked, every, ...rest } = draft
  const parts: Omit<ChartDraft, 'kind' | 'measure'> = {
    ...rest,
    ...(stacked === true && draft.split !== undefined && addsUp(measure) ? { stacked } : {}),
    ...(every !== undefined && (isDate(table, draft.by) || isDate(table, draft.split)) ? { every } : {}),
  }
  return {
    ...Object.fromEntries(
      partsOfChart[kind].flatMap((part) => (parts[part] === undefined ? [] : [[part, parts[part]]])),
    ),
    measure: kind === 'scatter' ? { how: 'count' } : measure,
  }
}

const across = (): Partial<Readonly<Record<ChartWidget['kind'], string>>> => ({
  line: say('Along'),
  area: say('Along'),
  pivot: say('A row for each'),
  heatmap: say('A row for each'),
  sankey: say('From'),
  funnel: say('A stage for each'),
  radar: say('A spoke for each'),
})
const second = (): Partial<Readonly<Record<ChartWidget['kind'], string>>> => ({
  pivot: say('A column for each'),
  heatmap: say('A column for each'),
  sankey: say('To'),
  scatter: say('Color and shape by'),
  radar: say('A shape for each'),
})
/** The settings of a chart, on a page and in a view. */
export function ChartParts({
  base,
  table,
  draft,
  set,
}: {
  readonly base: Base
  readonly table: Table
  readonly draft: ChartDraft
  /** Sets a part, or takes it away. */
  readonly set: <Part extends keyof ChartDraft>(part: Part, value: ChartDraft[Part] | undefined) => void
}): ReactNode {
  const { kind, measure } = draft,
    parts: readonly string[] = partsOfChart[kind]
  return (
    <>
      {kind === 'scatter' ? null : (
        <MeasureInput
          base={base}
          table={table}
          says={kind === 'combined' ? say('The columns show') : say('Measure')}
          measure={measure}
          change={(next) => set('measure', next)}
        />
      )}
      {!parts.includes('line') ? null : (
        <MeasureInput
          base={base}
          table={table}
          says={say('The line shows')}
          measure={draft.line}
          change={(next) => set('line', next)}
        />
      )}
      {!parts.includes('x') ? null : (
        <div className="ao-pair">
          <ChooseField
            says={say('Across')}
            table={table}
            value={draft.x}
            fits={(field) => isDay(field) || canMeasure(base, table, field)}
            change={(x) => set('x', x)}
          />
          <ChooseField
            says={say('Up')}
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
            says={across()[kind] ?? say('Split by')}
            table={table}
            value={draft.by}
            fits={(field) =>
              (kind !== 'line' && kind !== 'area') || isDay(field) || field.kind === 'number' || field.kind === 'choice'
            }
            change={(by) => set('by', by)}
          />
        )}
        {!parts.includes('split') ? null : (
          <ChooseField
            says={second()[kind] ?? say('And then by')}
            table={table}
            value={draft.split}
            {...(kind === 'heatmap' || kind === 'sankey' ? {} : { none: say('Nothing') })}
            fits={(field) => field.id !== draft.by}
            change={(split) => set('split', split)}
          />
        )}
      </div>
      {!parts.includes('stacked') || draft.split === undefined || !addsUp(measure) ? null : (
        <Choose
          says={say('The parts of one bar')}
          value={draft.stacked === true ? 'on' : 'beside'}
          options={[
            ['beside', say('Side by side')],
            ['on', say('On top of each other')],
          ]}
          change={(next) => set('stacked', next === 'on')}
        />
      )}
      <div className="ao-pair">
        {!parts.includes('every') || !(isDate(table, draft.by) || isDate(table, draft.split)) ? null : (
          <Choose
            says={say('Take dates together by')}
            value={draft.every ?? 'day'}
            options={Object.entries(periodNames())}
            change={(next) => set('every', next as Period)}
          />
        )}
        {!parts.includes('sort') ? null : (
          <Choose
            says={say('Order')}
            value={draft.sort}
            none={say('By itself')}
            options={[
              ['given', say('As the options or dates are')],
              ['largest', say('Largest first')],
              ['smallest', say('Smallest first')],
            ]}
            change={(next) => set('sort', next as ChartDraft['sort'])}
          />
        )}
        {!parts.includes('top') ? null : <TopInput value={draft.top} change={(top) => set('top', top)} />}
      </div>
      {!parts.includes('target') ? null : (
        <NumberInput says={say('Target')} value={draft.target} change={(target) => set('target', target)} />
      )}
      {!parts.includes('compare') ? null : (
        <div className="ao-pair">
          <ChooseField
            says={say('Only the current period of')}
            table={table}
            value={draft.compare?.field}
            none={say('No period, everything counts')}
            fits={isDay}
            change={(field) =>
              set('compare', field === undefined ? undefined : { field, every: draft.compare?.every ?? 'month' })
            }
          />
          {draft.compare === undefined ? null : (
            <Choose
              says={say('Compared with the one before')}
              value={draft.compare.every}
              options={periods.map((one) => [one, periodNames()[one]])}
              change={(every) =>
                draft.compare !== undefined && set('compare', { field: draft.compare.field, every: every as Period })
              }
            />
          )}
        </div>
      )}
    </>
  )
}
export const TopInput = ({
  value,
  change,
}: {
  readonly value: number | undefined
  readonly change: (value: number | undefined) => void
}): ReactNode => (
  <NumberInput
    says={say('Only the first')}
    value={value}
    change={(top) => change(top === undefined ? undefined : Math.min(200, Math.max(1, Math.round(top))))}
  />
)
export function Choose({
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
            {none ?? say('Choose')}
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
export const ChooseField = ({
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
  says = say('Measure'),
}: {
  readonly base: Base
  readonly table: Table
  /** Nothing is chosen yet without it. */
  readonly measure: Measure | undefined
  readonly change: (measure: Measure) => void
  readonly says?: string
}): ReactNode {
  const fields = fieldsOf(table).filter((field) => canMeasure(base, table, field) || field.id === measure?.field)
  return (
    <div className="ao-pair">
      <Choose
        says={says}
        value={measure?.how}
        options={Object.entries(howNames())}
        change={(next) => {
          const how = next as Measure['how'],
            field = measure?.field ?? fields[0]?.id
          change(how === 'count' || field === undefined ? { how } : { how, field })
        }}
      />
      {measure === undefined || measure.how === 'count' ? null : (
        <Choose
          says={fields.length === 0 ? say('Field (this table has no numbers)') : say('Field')}
          value={measure.field}
          options={fields.map(({ id, name }) => [id, name])}
          change={(field) => field !== undefined && change({ ...measure, field })}
        />
      )}
    </div>
  )
}
