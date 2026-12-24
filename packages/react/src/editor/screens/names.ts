import type { Measure, Period, Table, Widget } from '@agent-tables/engine'

export const kindNames: Readonly<Record<Widget['kind'], string>> = {
  number: 'Number',
  gauge: 'Gauge',
  bars: 'Bars on their side',
  columns: 'Columns',
  line: 'Line',
  area: 'Area',
  combined: 'Columns with a line',
  waterfall: 'Waterfall',
  pie: 'Pie',
  donut: 'Ring',
  treemap: 'Treemap',
  funnel: 'Funnel',
  radar: 'Radar',
  sankey: 'Flow from one field to another',
  scatter: 'Scatter',
  heatmap: 'Heatmap',
  pivot: 'Pivot table',
  list: 'List of records',
  review: 'Record review',
  form: 'Form',
  button: 'Button',
  header: 'Heading',
  text: 'Text',
}
export const periodNames: Readonly<Record<Period, string>> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  quarter: 'Quarter',
  year: 'Year',
}
export const howNames: Readonly<Record<Measure['how'], string>> = {
  count: 'How many records',
  sum: 'Sum of',
  average: 'Average of',
  min: 'Smallest',
  max: 'Largest',
}
export const measureName = (table: Table, { how, field }: Measure): string =>
  how === 'count' ? 'Records' : `${howNames[how]} ${table.fields[field ?? '']?.name ?? ''}`
