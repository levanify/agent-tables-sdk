import { Schema } from 'effect'
import { sortOf } from './charts.ts'
import { partsOfChart } from './edits/chart-parts.ts'
import { type Field, fieldId, type Measure, type Table, type ViewChart } from './model.ts'

/** What a chart does with a field: groups by it, takes it together, places records by it, or something else. */
export type Use = 'group' | 'place' | 'value' | Measure['how']
const uses: Readonly<Partial<Record<string, Use>>> = { by: 'group', split: 'group', x: 'place', y: 'place' }

/**
 * A chart with other fields in the place of its own. It asks for each field that this kind of chart draws with, by
 * going through all its parts, so a part that is added later is there too. A field that is gone keeps its ID.
 */
export function chartWith(table: Table, chart: ViewChart, fieldFor: (field: Field, use: Use) => string): ViewChart {
  const swap = (part: unknown, use: Use): unknown => {
    if (typeof part === 'string') {
      const field = Schema.is(fieldId)(part) ? table.fields[part] : undefined
      return field === undefined ? part : fieldFor(field, use)
    }
    if (typeof part !== 'object' || part === null) return part
    // Counting needs no field, also where one was left behind.
    if ('how' in part && part.how === 'count') return { how: 'count' }
    return Object.fromEntries(
      Object.entries(part).map(([key, one]) => [key, swap(one, 'how' in part ? (part.how as Use) : use)]),
    )
  }
  const names = partsOfChart[chart.kind],
    parts = names.flatMap((name) =>
      chart[name] === undefined ? [] : [[name, swap(chart[name], uses[name] ?? 'value')]],
    )
  return {
    kind: chart.kind,
    // A scatter shows each record by itself, so it takes nothing together.
    measure: chart.kind === 'scatter' ? { how: 'count' } : swap(chart.measure, 'value'),
    ...Object.fromEntries(parts),
    // What it is sorted by without a setting depends on the kind of field, which may be another one now.
    ...(names.includes('sort') ? { sort: sortOf(table, chart) } : {}),
  } as ViewChart
}
