import { baselineIn } from './baselines.ts'
import { type Cell, cell, isList, linked, lookedUp, lookOf, safeAddress, textOf } from './cells.ts'
import { mostInCell } from './files.ts'
import { chartWith, type Use } from './flat-chart.ts'
import {
  type Base,
  type Color,
  type ColorBy,
  colors,
  emptyBase,
  type Field,
  type Option,
  type Row,
  showsEach,
  type Table,
  type Value,
  type View,
} from './model.ts'
import { placeText, pointOf } from './places.ts'
import { doneOf } from './plan.ts'
import { groups, query } from './query.ts'
import { summaryIn } from './summaries.ts'
import { canPlace } from './view-fields.ts'
import { colorByOf, colorsIn, fieldsIn, groupsOf } from './views.ts'

/** What a field comes to: a field that people could have typed into, and its value for each record. */
interface Flat {
  readonly field: Field
  readonly values: readonly (Value | undefined)[]
}
type About = Pick<Field, 'id' | 'name' | 'order' | 'description'>
const mostOptions = 500
/** A moment that says nothing. When and by whom records were made shows only in fields for that. */
const noMoment = '2000-01-01T00:00:00.000Z'
const shownPlan = 'b_plan'

/**
 * One view as a base of its own, for somebody who may see that view and nothing else. It has one table with one
 * view, the records that pass its filter in its order, and the fields it shows. Whatever is worked out, linked or
 * a person is there as the text, number or date that it comes to, so nothing leads back to where it is from.
 * Fields that are hidden, but that the view needs to draw itself, are there as hidden fields. A chart has only those:
 * it shows no records, so none of the other fields go along.
 */
export function flatView(base: Base, table: Table, view: View): Base {
  // In a list, the records under each one show even where their link is hidden.
  const below = view.kind === 'list' && view.parent === undefined ? view.below?.[0] : undefined,
    rows = query(base, table, view),
    here = new Set(rows.map((row) => row.id)),
    all = fieldsIn(table, view),
    [first] = all,
    isShown = ({ id }: Field) =>
      view.kind !== 'chart' && (id === first?.id || !view.hidden.includes(id) || id === below)
  // A setting that this kind of view does not draw with brings no field along.
  const only = (id: string | undefined, ...kinds: readonly View['kind'][]) =>
    kinds.includes(view.kind) ? at(id) : undefined
  const at = (id: string | undefined) => (id === undefined ? undefined : table.fields[id]),
    colorBy = view.kind === 'chart' ? undefined : colorByOf(table, view),
    lane = only(view.group, 'kanban', 'timeline'),
    grouped =
      view.kind === 'grid' ? groupsOf(table, view) : lane === undefined ? [] : [{ field: lane.id, down: false }],
    start = only(view.start, 'calendar', 'timeline', 'gantt'),
    end = only(view.end, 'calendar', 'timeline', 'gantt'),
    cover = only(view.cover, 'gallery', 'kanban'),
    total = only(view.total, 'kanban'),
    place = only(view.place, 'map'),
    draws = [
      ...grouped.map(({ field }) => at(field)),
      start,
      end,
      cover,
      total,
      place,
      colorBy !== undefined && 'field' in colorBy ? at(colorBy.field) : undefined,
    ]
  const fields: Record<string, Field> = {},
    hidden: string[] = [],
    values: Record<string, Value>[] = rows.map(() => ({}))
  const add = ({ field, values: cells }: Flat, isHidden: boolean): string => {
    fields[field.id] = field
    if (isHidden) hidden.push(field.id)
    for (const [index, value] of cells.entries()) {
      const row = values[index]
      if (row !== undefined && value !== undefined) row[field.id] = value
    }
    return field.id
  }
  const next = () => Object.keys(fields).length + 1
  for (const field of all) {
    const shown = isShown(field)
    if (!shown && !draws.includes(field)) continue
    const about: About = {
      id: field.id,
      name: field.name,
      order: next(),
      ...(shown && field.description !== undefined ? { description: field.description } : {}),
    }
    const outer = grouped[0]?.field === field.id,
      isGroup = grouped.some((one) => one.field === field.id)
    // Lanes and groups without records show, so their names do as well.
    const flat = flatField(
      base,
      table,
      rows,
      field,
      about,
      outer && (lane !== undefined || view.hideEmptyGroups !== true),
    )
    const plain =
      (isGroup && (field.kind === 'person' || field.kind === 'link')
        ? inGroups(base, table, rows, field, about)
        : undefined) ?? flat
    // A map only needs to know where its pins are. The address beside that stays hidden.
    add(
      field === place && !shown && canPlace(field) ? { ...plain, values: plain.values.map(onlyPoint) } : plain,
      !shown,
    )
  }
  /** A field that the view needs and the table does not have. */
  const extra = (name: string, make: (about: About) => Flat): string => {
    let id = `f_${name.toLowerCase()}`
    while (table.fields[id] !== undefined) id += 'x'
    return add(make({ id, name, order: next() }), true)
  }
  const colored =
    colorBy === undefined || 'field' in colorBy ? colorBy : colorsOf(base, table, rows, { colorBy }, fields, extra)
  const ownLink = (id: string | undefined, name: string) => {
    const link = at(id)
    if (link?.kind !== 'link' || link.table !== table.id) return undefined
    return extra(name, (about) => ({
      field: { ...about, kind: 'link', table: table.id, mirror: `${about.id}back`, holds: true },
      values: rows.map((row) => someOf(linked(base, link, row).filter((one) => here.has(one)))),
    }))
  }
  const progress = only(view.progress, 'gantt'),
    plan = view.kind === 'gantt' ? baselineIn(table, view) : undefined
  const drawn = new Map<string, string>()
  const charted = (field: Field, use: Use): string => {
    const known = `${use} ${field.id}`,
      made = drawn.get(known)
    if (made !== undefined) return made
    let id = field.id
    while (fields[id] !== undefined || (id !== field.id && table.fields[id] !== undefined)) id += 'x'
    drawn.set(known, id)
    return add(flatFor(use, base, table, rows, field, { id, name: field.name, order: next() }), true)
  }
  const parts = {
    chart: view.kind !== 'chart' || view.chart === undefined ? undefined : chartWith(table, view.chart, charted),
    colorBy: colored,
    start: start?.id,
    end: end?.id,
    cover: cover?.id,
    total: total?.id,
    place: place?.id,
    baseline: plan === undefined ? undefined : shownPlan,
    critical: view.kind === 'gantt' ? view.critical : undefined,
    ...(view.kind === 'gantt' ? { after: ownLink(view.after, 'After') } : {}),
    ...(view.kind === 'list' ? { parent: ownLink(view.parent, 'Parent') } : {}),
    progress:
      progress === undefined
        ? undefined
        : extra('Progress', (about) => ({
            field: { ...about, kind: 'number', format: 'percent', decimals: 0, symbol: '' },
            values: rows.map((row) => doneOf(progress, cell(base, table, row, progress))),
          })),
    summaries: kept(view.summaries, (id) => {
      const field = fields[id],
        old = table.fields[id]
      return (
        field !== undefined &&
        !hidden.includes(id) &&
        old !== undefined &&
        summaryIn(base, table, view, old) !== undefined
      )
    }),
    group: lane?.id,
    groups: lane !== undefined || grouped.length === 0 ? undefined : grouped,
    hideEmptyGroups: view.hideEmptyGroups,
    rowHeight: view.rowHeight,
    frozen: view.frozen,
    scale: view.scale,
    workdays: view.workdays,
    cards: view.cards,
  }
  const flat: View = {
    id: view.id,
    name: view.name,
    order: 1,
    kind: view.kind,
    sorts: [],
    hidden,
    widths: kept(view.widths, (id) => fields[id] !== undefined) ?? {},
    ...(Object.fromEntries(Object.entries(parts).filter(([, part]) => part !== undefined)) as Partial<View>),
  }
  const records = rows.map(
    ({ id }, index): Row => ({
      id,
      order: index + 1,
      number: index + 1,
      at: noMoment,
      by: '',
      values: values[index] ?? {},
    }),
  )
  return {
    ...emptyBase,
    ...(base.zone === undefined ? {} : { zone: base.zone }),
    tables: {
      [table.id]: {
        id: table.id,
        name: table.name,
        order: 1,
        fields,
        records: Object.fromEntries(records.map((row) => [row.id, row])),
        views: { [view.id]: flat },
        // The view draws the days of the plan it compares with. What the plan is called, and since when, stays behind.
        ...(plan === undefined
          ? {}
          : {
              baselines: {
                [shownPlan]: {
                  ...plan,
                  id: shownPlan,
                  name: 'Plan',
                  order: 1,
                  at: noMoment,
                  days: kept(plan.days, (id) => here.has(id)) ?? {},
                },
              },
            }),
      },
    },
  }
}
function kept<Item>(
  items: Readonly<Record<string, Item>> | undefined,
  isKept: (id: string) => boolean,
): Record<string, Item> | undefined {
  return items === undefined ? undefined : Object.fromEntries(Object.entries(items).filter(([id]) => isKept(id)))
}
const someOf = (list: readonly string[]): readonly string[] | undefined => (list.length === 0 ? undefined : list)

/** The options that some record has, so that the others stay unknown. */
const usedIn = (options: readonly Option[], values: readonly (Value | undefined)[]): readonly Option[] => {
  const used = new Set(values.flat())
  return options.filter(({ id }) => used.has(id))
}
const isDay = (value: Cell): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}.*)?$/.test(value)
const onlyPoint = (value: Cell): string | undefined => {
  const point = pointOf(value)
  return point === undefined ? undefined : placeText({ address: '', point })
}
const minute = (value: Cell): string | undefined => (value === undefined ? undefined : String(value).slice(0, 16))

function flatField(
  base: Base,
  table: Table,
  rows: readonly Row[],
  field: Field,
  about: About,
  withUnused: boolean,
): Flat {
  const cells = rows.map((row) => cell(base, table, row, field))
  const asText = (): Flat => ({
    field: { ...about, kind: 'text' },
    values: cells.map((value) => textOf(base, field, value, table) || undefined),
  })
  if (!showsEach(field)) return flatLike(lookOf(base, field, table).field, about, cells, withUnused) ?? asText()
  const { look } = lookedUp(base, field, undefined, table),
    lists = cells.map((value) => lookedUp(base, field, value, table).cells)
  // Several options or files are still options and files. Several numbers are only a text.
  const all =
    look.kind === 'choice' || isList(look)
      ? lists.map((list) => someOf([...new Set(list.flat() as string[])]))
      : lists.every(({ length }) => length < 2)
        ? lists.map(([only]) => only)
        : undefined
  const kind = look.kind === 'choice' ? ({ ...look, kind: 'choices' } as const) : look
  return (all === undefined ? undefined : flatLike(kind, about, all, withUnused)) ?? asText()
}
/** The values as those of a plain field that shows them as this one does. Undefined if only text can. */
function flatLike(look: Field, about: About, cells: readonly Cell[], withUnused: boolean): Flat | undefined {
  switch (look.kind) {
    case 'choice':
    case 'choices': {
      const options = withUnused ? look.options : usedIn(look.options, cells)
      return { field: { ...about, kind: look.kind, options }, values: cells }
    }
    case 'files':
      return {
        field: { ...about, kind: 'files' },
        values: cells.map((value) => (value as string[] | undefined)?.slice(0, mostInCell)),
      }
    case 'number':
    case 'date':
    case 'rating':
    case 'duration':
    case 'checkbox':
    case 'barcode':
    case 'text':
    case 'long':
    case 'email':
    case 'url':
    case 'phone':
    case 'location':
    case 'signature': {
      const {
        default: _default,
        unique: _unique,
        lowest: _lowest,
        highest: _highest,
        ai: _ai,
        synced: _synced,
        description: _said,
        ...plain
      } = look as Field & Record<'default' | 'unique' | 'lowest' | 'highest' | 'ai', unknown>
      return { field: { ...plain, ...about } as Field, values: cells }
    }
    case 'counter':
      return look.prefix !== undefined || (look.digits ?? 1) > 1
        ? undefined
        : {
            field: { ...about, kind: 'number', format: 'plain', decimals: 0, symbol: '', grouped: false },
            values: cells,
          }
    case 'madeAt':
    case 'changedAt':
      return { field: { ...about, kind: 'date', time: true }, values: cells.map(minute) }
    case 'button':
      return { field: { ...about, kind: 'url' }, values: cells.map(safeAddress) }
    case 'formula':
    case 'rollup':
    case 'match':
      return workedOut(about, cells)
    default:
      return undefined
  }
}
/** Only its values tell what a formula makes. */
function workedOut(about: About, cells: readonly Cell[]): Flat | undefined {
  const filled = cells.filter((value) => value !== undefined)
  if (filled.length === 0) return undefined
  if (filled.every((value) => typeof value === 'number')) {
    const places = filled.map((value) => String(Number.parseFloat(value.toPrecision(12))).split('.')[1]?.length ?? 0),
      decimals = Math.min(
        8,
        places.reduce((most, one) => Math.max(most, one), 0),
      )
    return {
      field: { ...about, kind: 'number', format: 'plain', decimals, symbol: '', grouped: false },
      values: cells,
    }
  }
  if (filled.every((value) => typeof value === 'boolean'))
    return { field: { ...about, kind: 'checkbox' }, values: cells }
  if (!filled.every(isDay)) return undefined
  const time = filled.some((value) => value.length > 10)
  return {
    field: { ...about, kind: 'date', time },
    values: cells.map((value) =>
      time && value !== undefined && String(value).length === 10 ? `${value}T00:00` : minute(value),
    ),
  }
}

/** A field as far as a chart uses it, so that nothing goes along that the chart does not draw with. */
function flatFor(use: Use, base: Base, table: Table, rows: readonly Row[], field: Field, about: About): Flat {
  const cells = rows.map((row) => cell(base, table, row, field)),
    numbers = cells.map((value) => (typeof value === 'number' ? value : undefined)),
    isDate = field.kind === 'date' || field.kind === 'madeAt',
    asTexts = (values: Flat['values']): Flat => ({ field: { ...about, kind: 'text' }, values })
  const flat = flatField(base, table, rows, field, about, use === 'group')
  switch (use) {
    case 'value':
      return flat
    case 'group':
      // Everything else becomes options with names, or only names if there are too many.
      return isDate || field.kind === 'choice' || field.kind === 'choices'
        ? flat
        : (inGroups(base, table, rows, field, about) ??
            asTexts(cells.map((value) => textOf(base, field, value, table) || undefined)))
    case 'place':
      return isDate || flat.field.kind === 'number' || flat.field.kind === 'duration'
        ? flat
        : (workedOut(about, numbers) ?? asTexts(numbers))
    default: {
      if (field.kind === 'number' || field.kind === 'duration') return flat
      const isLowOrHigh = use === 'min' || use === 'max',
        hasNumbers = numbers.some((value) => value !== undefined)
      // The lowest or highest can be a date or a text. A sum has only numbers, which show here without a format.
      return isLowOrHigh && !hasNumbers && cells.some((value) => typeof value === 'string')
        ? { ...flat, values: flat.values.map((value, index) => (typeof cells[index] === 'string' ? value : undefined)) }
        : asTexts(numbers)
    }
  }
}
/** People, records and whatever else makes lanes or groups, as options that have only their names. */
function inGroups(base: Base, table: Table, rows: readonly Row[], field: Field, about: About): Flat | undefined {
  const found = groups(base, table, rows, field).filter(({ key }) => key !== '')
  if (found.length > mostOptions) return undefined
  const lists = new Map<string, string[]>()
  const options = found.map(({ name, rows: those }, index): Option => {
    const id = `o_${index + 1}`
    for (const row of those) lists.set(row.id, [...(lists.get(row.id) ?? []), id])
    return { id, name: name.slice(0, 200), color: 'gray' }
  })
  return { field: { ...about, kind: 'choices', options }, values: rows.map((row) => lists.get(row.id)) }
}

/** The colors that conditions give, as they came out. The conditions themselves can say what is hidden. */
function colorsOf(
  base: Base,
  table: Table,
  rows: readonly Row[],
  view: Pick<View, 'colorBy'>,
  fields: Readonly<Record<string, Field>>,
  extra: (name: string, make: (about: About) => Flat) => string,
): ColorBy | undefined {
  const colorOf = colorsIn(base, table, view),
    { colorBy } = view
  if (colorBy === undefined || 'field' in colorBy) return colorBy
  const cells = new Set(colorBy.conditions.map(({ field }) => field)),
    conditions: Extract<ColorBy, { conditions: unknown }>['conditions'][number][] = []
  for (const colored of cells) {
    if (colored !== undefined && fields[colored] === undefined) continue
    const found = rows.map((row) => colorOf(row, colored)),
      used = colors.filter((color) => found.includes(color)),
      optionOf = (color: Color) => `o_${color}`
    if (used.length === 0) continue
    const id = extra(`Color${conditions.length === 0 ? '' : conditions.length + 1}`, (about) => ({
      field: { ...about, kind: 'choice', options: used.map((color) => ({ id: optionOf(color), name: color, color })) },
      values: found.map((color) => (color === undefined ? undefined : optionOf(color))),
    }))
    for (const color of used)
      conditions.push({
        filter: { match: 'all', rules: [{ field: id, test: 'is', value: optionOf(color) }] },
        color,
        ...(colored === undefined ? {} : { field: colored }),
      })
  }
  return conditions.length === 0 ? undefined : { conditions }
}
