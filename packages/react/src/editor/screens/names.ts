import type { Measure, Period, Table, Widget } from '@agent-tables/engine'
import { say } from '../../words/say.ts'

export const kindNames = (): Readonly<Record<Widget['kind'], string>> => ({
  number: say('Number'),
  gauge: say('Gauge'),
  bars: say('Bars on their side'),
  columns: say('Columns'),
  line: say('Line'),
  area: say('Area'),
  combined: say('Columns with a line'),
  waterfall: say('Waterfall'),
  pie: say('Pie'),
  donut: say('Ring'),
  treemap: say('Treemap'),
  funnel: say('Funnel'),
  radar: say('Radar'),
  sankey: say('Flow from one field to another'),
  scatter: say('Scatter'),
  heatmap: say('Heatmap'),
  pivot: say('Pivot table'),
  list: say('List of records'),
  review: say('Record review'),
  form: say('Form'),
  button: say('Button'),
  header: say('Heading'),
  text: say('Text'),
})
export const periodNames = (): Readonly<Record<Period, string>> => ({
  day: say('Day'),
  week: say('Week'),
  month: say('Month'),
  quarter: say('Quarter'),
  year: say('Year'),
})
export const howNames = (): Readonly<Record<Measure['how'], string>> => ({
  count: say('How many records'),
  sum: say('Sum of'),
  average: say('Average of'),
  min: say('Smallest'),
  max: say('Largest'),
})
export function measureOf(how: Measure['how'], field: string): string {
  switch (how) {
    case 'count':
      return say('Records')
    case 'sum':
      return say('Sum of {field}', { field })
    case 'average':
      return say('Average of {field}', { field })
    case 'min':
      return say('Smallest {field}', { field })
    case 'max':
      return say('Largest {field}', { field })
  }
}
export const measureName = (table: Table, { how, field }: Measure): string =>
  measureOf(how, table.fields[field ?? '']?.name ?? '')
