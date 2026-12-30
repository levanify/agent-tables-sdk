import { type Cell, cell, numberText, textOf } from './cells.ts'
import {
  type Base,
  type ChartWidget,
  type Dashboard,
  type Field,
  type Measure,
  type Period,
  type Row,
  recordsOf,
  type Table,
  type ViewChart,
} from './model.ts'
import { periodName, shifted, startOf } from './periods.ts'
import { type Group, groups, measured, measuredText, passesAll, query } from './query.ts'

/** One bar, point or slice, or one part of it. */
export interface Mark {
  readonly key: string
  readonly name: string
  readonly rows: readonly Row[]
  readonly value: number
  readonly text: string
}
/** A second field gives every mark one part for each series, in the same order. */
export interface Point extends Mark {
  readonly parts: readonly Mark[]
}
export interface Series {
  readonly key: string
  readonly name: string
  /** Its colour, dash and shape: 1 to 7, or 8 for everything else. */
  readonly slot: number
}
export interface ChartData {
  readonly points: readonly Point[]
  readonly series: readonly Series[]
  /** Points that `top` left out. */
  readonly more: number
  /** All the records together. */
  readonly total: Point | undefined
}
export const otherKey = ' other'
export const mostSeries = 7
const mostPeriods = 400,
  mostTiles = 30,
  mostNodes = 10,
  mostSpokes = 12,
  mostColumns = 24
/** What is drawn, wherever it stands: on a page or as a view. */
type Drawn = ChartWidget | ViewChart
const isDate = (field: Field) => field.kind === 'date' || field.kind === 'madeAt'
const fieldIn = (table: Table, id: string | undefined): Field | undefined =>
  id === undefined ? undefined : table.fields[id]
/** Only amounts that add up can stand on top of each other. */
export const addsUp = ({ how }: Measure): boolean => how === 'count' || how === 'sum'

/** The records behind a widget: those that pass its own filter and the one of the whole dashboard. */
export function rowsOf(
  base: Base,
  table: Table,
  widget: Pick<ChartWidget, 'filter' | 'sorts'>,
  filters: Dashboard['filters'] = [],
): readonly Row[] {
  const wider = filters.filter((one) => one.table === table.id)
  return query(base, table, { filter: widget.filter, sorts: widget.sorts ?? [] }).filter((row) =>
    wider.every(({ filter }) => passesAll(base, table, row, filter)),
  )
}

/** Records split by a field, where the dates of one period are together. */
function groupsBy(base: Base, table: Table, rows: readonly Row[], field: Field, every: Period | undefined) {
  if (!isDate(field) || every === undefined) return groups(base, table, rows, field)
  const found = new Map<string, Row[]>()
  for (const row of rows) {
    const value = cell(base, table, row, field),
      key = value === undefined ? '' : startOf(String(value), every),
      list = found.get(key)
    if (list === undefined) found.set(key, [row])
    else list.push(row)
  }
  return [...found]
    .map(([key, rows]): Group => ({ key, name: key === '' ? '' : periodName(key, every), rows }))
    .sort((a, b) => Number(a.key === '') - Number(b.key === '') || (a.key < b.key ? -1 : 1))
}
/** A month without records is a gap that people should see. */
function withQuiet(all: readonly Group[], every: Period): readonly Group[] {
  const known = new Map(all.map((group) => [group.key, group])),
    days = all.filter(({ key }) => key !== ''),
    blank = known.get(''),
    first = days[0]?.key,
    last = days.at(-1)?.key
  if (first === undefined || last === undefined) return all
  const filled: Group[] = []
  for (let key = first; key <= last; key = shifted(key, every, 1)) {
    if (filled.length === mostPeriods) return all
    filled.push(known.get(key) ?? { key, name: periodName(key, every), rows: [] })
  }
  return blank === undefined ? filled : [...filled, blank]
}

/** The series of a second field. They come from all records, so a filter does not give one a new colour. */
function seriesOf(
  base: Base,
  table: Table,
  field: Field,
  every: Period | undefined,
  most = mostSeries,
): readonly Series[] {
  const all = groupsBy(base, table, recordsOf(table), field, every).filter(
    ({ rows }) => rows.length > 0 || field.kind === 'choice' || field.kind === 'choices',
  )
  const kept =
    all.length <= most
      ? all
      : [...all].sort((a, b) => b.rows.length - a.rows.length || (a.key < b.key ? -1 : 1)).slice(0, most)
  const named = all
    .filter((group) => kept.includes(group))
    .map(({ key, name }, at) => ({ key, name: name || 'Blank', slot: at + 1 }))
  return named.length === all.length ? named : [...named, { key: otherKey, name: 'Other', slot: most + 1 }]
}
function partsOf(
  base: Base,
  table: Table,
  rows: readonly Row[],
  widget: Drawn,
  split: Field,
  series: readonly Series[],
): readonly Mark[] {
  const found = new Map(groupsBy(base, table, rows, split, widget.every).map((group) => [group.key, group.rows])),
    known = new Set(series.map(({ key }) => key))
  return series.map(({ key, name }) => {
    const own =
      key === otherKey ? [...found].flatMap(([one, rows]) => (known.has(one) ? [] : rows)) : (found.get(key) ?? [])
    return markOf(base, table, widget, { key, name, rows: own })
  })
}
function markOf(base: Base, table: Table, { measure }: Pick<Drawn, 'measure'>, { key, name, rows }: Group): Mark {
  const value = measured(base, table, rows, measure)
  return {
    key,
    name: name || 'Blank',
    rows,
    value: Number(value) || 0,
    text: rows.length === 0 && !addsUp(measure) ? '' : measuredText(table, measure, value),
  }
}

/** The kinds whose parts have to add up to the whole, each with the most parts it shows. The rest becomes one. */
const wholes: Readonly<Partial<Record<Drawn['kind'], number>>> = {
  pie: mostSeries,
  donut: mostSeries,
  treemap: mostTiles,
  sankey: mostNodes,
  waterfall: mostTiles,
}
/** Options and dates keep their order. Anything else goes from large to small. */
export function sortOf(table: Table, { by: id, kind, sort }: Drawn): NonNullable<Drawn['sort']> {
  const by = fieldIn(table, id),
    hasOrder = by?.kind === 'choice' || by?.kind === 'choices' || (by !== undefined && isDate(by)) || kind === 'pivot'
  return sort ?? (hasOrder ? 'given' : 'largest')
}
/** The kinds that do not run along the time, so a month without records is nothing to see. */
const timeless: readonly Drawn['kind'][] = ['pie', 'donut', 'treemap', 'sankey', 'funnel', 'radar']
/** What a chart or pivot table shows. */
export function chartOf(base: Base, table: Table, widget: Drawn, rows: readonly Row[]): ChartData {
  const by = fieldIn(table, widget.by),
    split = fieldIn(table, widget.split),
    { kind, every, measure, top } = widget
  if (by === undefined) return { points: [], series: [], more: 0, total: undefined }
  // The columns of a heatmap have no colours of their own, so there can be more of them.
  const series =
      split === undefined ? [] : seriesOf(base, table, split, every, kind === 'heatmap' ? mostColumns : mostSeries),
    isTrend = kind === 'line' || kind === 'area',
    isWhole = wholes[kind] !== undefined
  const point = (group: Group): Point => ({
    ...markOf(base, table, widget, group),
    parts: split === undefined ? [] : partsOf(base, table, group.rows, widget, split, series),
  })
  const found = groupsBy(base, table, rows, by, every),
    all =
      isDate(by) && every !== undefined && addsUp(measure) && !timeless.includes(kind) ? withQuiet(found, every) : found
  const total = point({ key: ' total', name: 'Total', rows })
  // A blank has no place on a line, and neither has the average of nothing.
  if (isTrend) {
    const has = ({ key, rows }: Group) => key !== '' && measured(base, table, rows, measure) !== undefined
    return { points: all.filter(has).map(point), series, more: 0, total }
  }
  const sort = sortOf(table, widget)
  // Nobody is at a stage that has no name.
  const points = (kind === 'funnel' ? all.filter(({ key }) => key !== '') : all).map(point),
    sorted =
      sort === 'given'
        ? points
        : [...points].sort((a, b) => (sort === 'largest' ? b.value - a.value : a.value - b.value))
  const limit = wholes[kind] ?? (kind === 'radar' ? mostSpokes : sorted.length),
    most = Math.min(top ?? limit, limit)
  if (sorted.length <= most || (isWhole && top === undefined && sorted.length === most + 1))
    return { points: sorted, series, more: 0, total }
  const kept = sorted.slice(0, most)
  if (!isWhole) return { points: kept, series, more: sorted.length - most, total }
  // The parts of a whole have to add up to it.
  const rest = sorted.slice(most).flatMap(({ rows }) => rows)
  return { points: [...kept, point({ key: otherKey, name: 'Other', rows: rest })], series, more: 0, total }
}

/** The second measure of a combined chart, for the points that its columns have. */
export const lineOf = (base: Base, table: Table, measure: Measure, points: readonly Mark[]): readonly Mark[] =>
  points.map((point) => markOf(base, table, { measure }, point))
/** Whether two measures can share one axis. Two scales on one chart would suggest a link that is not there. */
export function isSameUnit(table: Table, one: Measure, other: Measure): boolean {
  const unit = ({ how, field: id }: Measure) => {
    const field = fieldIn(table, id)
    if (how === 'count' || field === undefined) return 'count'
    return field.kind === 'number' && field.format !== 'plain'
      ? `${field.format} ${field.format === 'money' ? field.symbol : ''}`
      : field.id
  }
  return unit(one) === unit(other)
}
export interface Tier {
  readonly from: number
  readonly to: number
}
/** Where each step of a waterfall starts and ends, one on top of the other. */
export function stepsOf(points: readonly Mark[]): readonly Tier[] {
  let sum = 0
  return points.map(({ value }) => {
    const from = sum
    sum += value
    return { from, to: sum }
  })
}

export interface Figure {
  readonly text: string
  readonly rows: readonly Row[]
  readonly target?: { readonly text: string; readonly share: number }
  readonly before?: {
    /** The two periods in words, such as "Dec 2026" and "Nov 2026". */
    readonly now: string
    readonly earlier: string
    readonly text: string
    /** From -1 upward. Nothing when there was nothing before. */
    readonly change: number | undefined
  }
}
/** The one number of a widget, with its target and the period before. */
export function figureOf(base: Base, table: Table, widget: Drawn, rows: readonly Row[], today: string): Figure {
  const { measure, target, compare } = widget,
    of = fieldIn(table, measure.field),
    date = fieldIn(table, compare?.field)
  const said = (value: number | string | undefined) =>
    value === undefined
      ? '–'
      : typeof value === 'string' && of !== undefined && isDate(of)
        ? value.slice(0, 10)
        : typeof value === 'string' && of !== undefined
          ? textOf(base, of, value, table)
          : measuredText(table, measure, value)
  const from = compare === undefined || date === undefined ? undefined : startOf(today, compare.every),
    inPeriod = (start: string) =>
      rows.filter((row) => {
        const value: Cell = date === undefined ? undefined : cell(base, table, row, date)
        return value !== undefined && compare !== undefined && startOf(String(value), compare.every) === start
      })
  const shown = from === undefined ? rows : inPeriod(from),
    value = measured(base, table, shown, measure)
  const figure = {
    text: said(value),
    rows: shown,
    ...(target === undefined || typeof value !== 'number'
      ? {}
      : {
          target: {
            text: measure.how !== 'count' && of?.kind === 'number' ? numberText(target, of) : String(target),
            share: target === 0 ? 1 : value / target,
          },
        }),
  }
  if (from === undefined || compare === undefined) return figure
  const start = shifted(from, compare.every, -1),
    then = measured(base, table, inPeriod(start), measure)
  return {
    ...figure,
    before: {
      now: periodName(from, compare.every),
      earlier: periodName(start, compare.every),
      text: said(then),
      change:
        typeof value === 'number' && typeof then === 'number' && then !== 0
          ? (value - then) / Math.abs(then)
          : undefined,
    },
  }
}

export interface Dot {
  readonly row: Row
  readonly x: number
  readonly y: number
  readonly texts: readonly [string, string]
  readonly slot: number
}
/** Records placed by two of their fields. Those without both are left out. */
export function dotsOf(base: Base, table: Table, widget: Drawn, rows: readonly Row[]) {
  const x = fieldIn(table, widget.x),
    y = fieldIn(table, widget.y),
    split = fieldIn(table, widget.split)
  const series = split === undefined ? [] : seriesOf(base, table, split, widget.every)
  if (x === undefined || y === undefined) return { dots: [], series }
  const place = (value: Cell, field: Field): number | undefined => {
    const number = isDate(field) && typeof value === 'string' ? Date.parse(`${value.slice(0, 10)}T00:00:00Z`) : value
    return typeof number === 'number' && Number.isFinite(number) ? number : undefined
  }
  // A record with several options shows as the first of them.
  const slots = new Map<Row, number>()
  if (split !== undefined)
    for (const group of groupsBy(base, table, rows, split, widget.every)) {
      const slot = (series.find(({ key }) => key === group.key) ?? series.at(-1))?.slot ?? 1
      for (const row of group.rows) if (!slots.has(row)) slots.set(row, slot)
    }
  const dots = rows.flatMap((row): Dot[] => {
    const across = cell(base, table, row, x),
      up = cell(base, table, row, y),
      left = place(across, x),
      top = place(up, y)
    return left === undefined || top === undefined
      ? []
      : [
          {
            row,
            x: left,
            y: top,
            texts: [textOf(base, x, across, table), textOf(base, y, up, table)],
            slot: slots.get(row) ?? 1,
          },
        ]
  })
  return { dots, series }
}
