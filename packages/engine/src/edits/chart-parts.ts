import { Schema } from 'effect'
import { addsUp } from '../charts.ts'
import { type ChartWidget, chartKinds, hows, period, sortedBy, type Table, type ViewChart } from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { whole, without } from '../schema.ts'
import { find } from '../values.ts'
import { each, fieldKey } from './edit.ts'

const measure = Schema.Struct({
  how: Schema.Literals(without(hows, ['list'])),
  field: Schema.optional(Schema.NullOr(fieldKey)),
})
/** The settings of a chart, on a page and in a view. */
export const chartParts = {
  by: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'The field whose values make the bars, points, slices or rows',
  }),
  split: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description:
      'A second field that splits each bar, line or area, makes the columns of a pivot or heatmap, colours a scatter, or is where a sankey leads to',
  }),
  stacked: Schema.optional(Schema.Boolean).annotate({
    description: 'bars and columns with a split: on top of each other, not side by side',
  }),
  every: Schema.optional(Schema.NullOr(period)).annotate({
    description: 'Takes dates together: a point for each month and so on',
  }),
  sort: Schema.optional(Schema.NullOr(sortedBy)).annotate({
    description: 'given keeps the order of the options or dates',
  }),
  top: Schema.optional(Schema.NullOr(whole(1, 200))).annotate({
    description: 'Only the first ones. pie, donut, treemap, sankey and waterfall add up the rest',
  }),
  measure: Schema.optional(measure).annotate({ description: 'What is added up. The number of records without it' }),
  line: Schema.optional(Schema.NullOr(measure)).annotate({
    description: 'combined: a second measure, drawn as a line with the columns',
  }),
  x: Schema.optional(Schema.NullOr(fieldKey)).annotate({ description: 'scatter: a number or date field' }),
  y: Schema.optional(Schema.NullOr(fieldKey)).annotate({ description: 'scatter: a number field' }),
  target: Schema.optional(Schema.NullOr(Schema.Finite)).annotate({
    description: 'number and gauge: what it should reach',
  }),
  compare: Schema.optional(Schema.NullOr(Schema.Struct({ field: fieldKey, every: period }))).annotate({
    description: 'number: counts only the current period of this date field, and shows the change from the one before',
  }),
}
export const chartSays =
  'bars lie on their side, columns stand up. pivot is a table of by against split, and heatmap is the same in shades. funnel shows how much is left at each stage, waterfall how each part adds to the total, sankey what goes from by to split, treemap parts as areas, radar several values around a point, gauge one number against its target, and combined columns with a line'
type Input = { readonly [Part in keyof typeof chartParts]?: (typeof chartParts)[Part]['Type'] | undefined }
type Part = Exclude<keyof Input, 'measure'>
const split = ['by', 'split', 'stacked', 'every', 'sort', 'top'] as const
/** What can be set for each kind of chart, besides its measure. */
export const partsOfChart: Readonly<Record<ViewChart['kind'], readonly Part[]>> = {
  number: ['target', 'compare'],
  bars: split,
  columns: split,
  line: ['by', 'split', 'every'],
  area: ['by', 'split', 'every'],
  pie: ['by', 'every', 'sort', 'top'],
  donut: ['by', 'every', 'sort', 'top'],
  scatter: ['x', 'y', 'split'],
  pivot: ['by', 'split', 'every', 'sort', 'top'],
  radar: ['by', 'split', 'every', 'sort', 'top'],
  funnel: ['by', 'every', 'sort', 'top'],
  treemap: ['by', 'every', 'sort', 'top'],
  sankey: ['by', 'split', 'every', 'sort', 'top'],
  gauge: ['target'],
  heatmap: ['by', 'split', 'every', 'sort', 'top'],
  waterfall: ['by', 'every', 'sort', 'top'],
  combined: ['by', 'line', 'every', 'sort', 'top'],
}
const addUp: readonly ChartWidget['kind'][] = ['funnel', 'treemap', 'sankey', 'waterfall']
const isDay = ({ kind }: Table['fields'][string]) => kind === 'date' || kind === 'madeAt' || kind === 'changedAt'

/** The settings with IDs, or what is wrong with them. `said` is how messages call the chart. */
export function chartIn(
  table: Table,
  kind: ChartWidget['kind'],
  input: Input,
  said: string,
): Omit<ViewChart, 'kind'> | Refusal {
  const { measure = { how: 'count' }, line } = input
  const named = each(
    [input.by, input.split, input.x, input.y, measure.field, input.compare?.field, line?.field],
    (one) => (one === undefined || one === null ? undefined : find('field', table.fields, one)),
  )
  if (isRefusal(named)) return named
  const [by, second, x, y, of, date, lineOf] = named,
    parts = kind === 'list' ? [] : partsOfChart[kind]
  if (parts.includes('by') && by === undefined) return refuse('invalid', `${said} needs a field to split by`)
  if (kind === 'sankey' && second === undefined)
    return refuse('invalid', `${said} needs a second field in "split", for where each part leads to`)
  if (kind === 'heatmap' && second === undefined)
    return refuse('invalid', `${said} needs a second field in "split", for its columns`)
  if (kind === 'scatter' && (x === undefined || y === undefined))
    return refuse('invalid', `${said} needs an x and a y field`)
  if (kind === 'gauge' && typeof input.target !== 'number')
    return refuse('invalid', `${said} needs a target to be measured against`)
  if (kind === 'combined' && !line) return refuse('invalid', `${said} needs a second measure in "line"`)
  for (const [one, field] of [[measure, of] as const, ...(line ? [[line, lineOf] as const] : [])])
    if (one.how !== 'count' && field === undefined)
      return refuse('invalid', `${said} needs a field to take the ${one.how} of`)
  if (date !== undefined && !isDay(date)) return refuse('invalid', `${date.name} is not a date`)
  if (second !== undefined && second.id === by?.id) return refuse('invalid', `${said} is split by ${second.name} twice`)
  const isStacked = input.stacked === true || (kind === 'area' && second !== undefined)
  if (isStacked && !addsUp(measure as ChartWidget['measure']))
    return refuse('invalid', `${said} cannot stack the ${measure.how}, because only counts and sums add up`)
  if (addUp.includes(kind) && !addsUp(measure as ChartWidget['measure']))
    return refuse('invalid', `${said} cannot show the ${measure.how}, because only counts and sums add up`)
  return {
    ...(by === undefined ? {} : { by: by.id }),
    ...(second === undefined ? {} : { split: second.id }),
    ...(input.stacked === undefined ? {} : { stacked: input.stacked }),
    ...(input.every ? { every: input.every } : {}),
    ...(input.sort ? { sort: input.sort } : {}),
    ...(input.top ? { top: input.top } : {}),
    measure: { how: measure.how, ...(of === undefined ? {} : { field: of.id }) },
    ...(line ? { line: { how: line.how, ...(lineOf === undefined ? {} : { field: lineOf.id }) } } : {}),
    ...(x === undefined ? {} : { x: x.id }),
    ...(y === undefined ? {} : { y: y.id }),
    ...(typeof input.target === 'number' ? { target: input.target } : {}),
    ...(date === undefined || !input.compare ? {} : { compare: { field: date.id, every: input.compare.every } }),
  }
}
/** Says no to a setting that this kind does not have. */
export function strangePart(
  said: string,
  kind: string,
  fits: readonly string[],
  given: Readonly<Record<string, unknown>>,
): Refusal | undefined {
  const [strange] = Object.keys(given).filter(
    (part) => given[part] !== undefined && given[part] !== null && !fits.includes(part),
  )
  return strange === undefined ? undefined : refuse('invalid', `${said} is a ${kind}, which has no "${strange}"`)
}
export const viewChartInput = Schema.Struct({
  kind: Schema.Literals(without(chartKinds, ['list'])).annotate({ description: chartSays }),
  ...chartParts,
})
export function viewChartIn(table: Table, { kind, ...input }: typeof viewChartInput.Type): ViewChart | Refusal {
  const { measure: _measure, ...parts } = input,
    chart = strangePart('The chart', kind, partsOfChart[kind], parts) ?? chartIn(table, kind, input, 'The chart')
  return isRefusal(chart) ? chart : { kind, ...chart }
}
