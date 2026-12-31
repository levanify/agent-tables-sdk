/** Views of a table. */
import { Schema } from 'effect'
import { rulesIn } from '../filters.ts'
import {
  type Base,
  color,
  type Field,
  fieldsOf,
  inOrder,
  name,
  rowHeights,
  summaryKinds,
  type Table,
  type View,
  viewId,
  viewKinds,
} from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { list, whole, withDefault } from '../schema.ts'
import { summariesFor, summaryIn } from '../summaries.ts'
import { find } from '../values.ts'
import { canBeLane, viewGuess } from '../view-fields.ts'
import { colorByOf, groupsOf, type ViewSettings } from '../views.ts'
import {
  before,
  type Context,
  each,
  edit,
  fieldKey,
  idFor,
  key,
  last,
  ownId,
  placeBefore,
  tableIn,
  tableKey,
} from './edit.ts'
import { filterIn, filterInput, type Held, heldBy, idOf, sortInput, sortsIn } from './rules.ts'
import { extrasIn, extrasParts, keptExtras } from './view-extras.ts'

const viewParts = {
  filter: Schema.optional(Schema.NullOr(filterInput)),
  sorts: Schema.optional(list(sortInput, 10)),
  hidden: Schema.optional(Schema.Array(fieldKey)).annotate({ description: 'Fields that are not shown' }),
  group: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description:
      'kanban: the choice, person or link field that makes the lanes. timeline: makes groups. grid: short for groups with this one field',
  }),
  start: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'calendar, timeline and gantt: the date field',
  }),
  end: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'calendar, timeline and gantt: the date field where it ends. In a gantt, no end is a milestone',
  }),
  cover: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'gallery and kanban: the files field whose first picture is shown',
  }),
  widths: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Finite.check(Schema.isGreaterThanOrEqualTo(60), Schema.isLessThanOrEqualTo(1_000)),
    ),
  ),
  groups: Schema.optional(list(sortInput, 3)).annotate({ description: 'grid: groups in groups, the outermost first' }),
  hideEmptyGroups: Schema.optional(Schema.Boolean).annotate({
    description: 'grid: leave out options that no record has',
  }),
  rowHeight: Schema.optional(Schema.Literals(rowHeights)).annotate({
    description: 'grid: higher rows show more lines of a text. Short without it',
  }),
  colorBy: Schema.optional(
    Schema.NullOr(
      Schema.Union([
        Schema.Struct({ field: fieldKey }),
        Schema.Struct({
          conditions: list(Schema.Struct({ filter: filterInput, color, field: Schema.optional(fieldKey) }), 20, 1),
        }),
      ]),
    ),
  ).annotate({
    description:
      'Colors records by {"field": a choice field}, or by {"conditions": [{"filter", "color"}]} where the first that passes counts. A condition with a field colors only that cell. Null takes the colors away',
  }),
  summaries: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Schema.Literals(summaryKinds)))).annotate({
    description: 'grid: fields, each with what stands under its column. Null takes it away, and the rest stay',
  }),
  frozen: Schema.optional(whole(0, 200)).annotate({
    description: 'grid: how many of the first columns stay while the rest scrolls. One without it',
  }),
  fieldOrder: Schema.optional(Schema.Array(fieldKey)).annotate({
    description: 'Fields in the order of this view, after the first field of the table. Missing ones follow',
  }),
  locked: Schema.optional(Schema.Boolean).annotate({
    description: 'A locked view takes no change until one with "locked": false',
  }),
  personal: Schema.optional(Schema.Boolean).annotate({
    description: 'Only you see it, and only you change it. Nobody else who has the base gets it',
  }),
  ...extrasParts,
}
type ViewParts = { readonly [Part in keyof typeof viewParts]?: (typeof viewParts)[Part]['Type'] }
const isDay = (field: Field) => field.kind === 'date' || field.kind === 'madeAt' || field.kind === 'changedAt'
const isDated = (kind: View['kind']) => kind === 'calendar' || kind === 'timeline' || kind === 'gantt'
const fitsLane = (kind: View['kind'], field: Field | undefined) =>
  kind !== 'kanban' || (field !== undefined && canBeLane(field))
function viewIn(
  base: Base,
  table: Table,
  about: Pick<View, 'id' | 'name' | 'order' | 'kind'>,
  { filter, sorts = [], hidden = [], group, start, end, cover, widths = {}, ...more }: ViewParts,
  held?: Held,
): View | Refusal {
  const fields = fieldsOf(table),
    toId = idOf(table)
  const rules = filter === undefined || filter === null ? undefined : filterIn(base, table, filter, held),
    order = sortsIn(table, sorts),
    out = each(hidden, toId),
    by = group ?? (about.kind === 'kanban' ? viewGuess(table, 'kanban').group : undefined),
    from = start ?? (isDated(about.kind) ? fields.find(isDay)?.id : undefined),
    places = each([by, from, end ?? undefined, cover ?? undefined], (one) => (one === undefined ? '' : toId(one)))
  if (isRefusal(rules)) return rules
  if (isRefusal(order)) return order
  if (isRefusal(out)) return out
  if (isRefusal(places)) return places
  const [groupId = '', startId = '', endId = '', coverId = ''] = places
  if (coverId !== '' && table.fields[coverId]?.kind !== 'files')
    return refuse('invalid', `${table.fields[coverId]?.name} does not hold files, so it cannot be the cover`)
  if (about.kind === 'kanban' && !fitsLane('kanban', table.fields[groupId]))
    return refuse('invalid', 'A kanban view needs a choice, person or link field for its lanes')
  for (const id of [startId, endId]) {
    const field = table.fields[id]
    if (field !== undefined && !isDay(field)) return refuse('invalid', `${field.name} is not a date`)
  }
  if (isDated(about.kind) && startId === '') return refuse('invalid', `A ${about.kind} needs a date field`)
  const extras = extrasIn(base, table, about.kind, more)
  if (isRefusal(extras)) return extras
  return {
    ...about,
    sorts: order,
    hidden: out,
    widths: Object.fromEntries(Object.entries(widths).filter(([id]) => table.fields[id] !== undefined)),
    ...(rulesIn(rules).length === 0 ? {} : { filter: rules }),
    ...(groupId === '' || about.kind === 'grid' ? {} : { group: groupId }),
    ...(startId === '' ? {} : { start: startId }),
    ...(endId === '' ? {} : { end: endId }),
    ...(coverId === '' ? {} : { cover: coverId }),
    ...extras,
  }
}

/** The settings that are given, and for the rest what the old view has, without what a deleted field left behind. */
function settingsIn(
  base: Base,
  table: Table,
  kind: View['kind'],
  input: ViewParts,
  old: ViewSettings = { kind },
): Omit<ViewSettings, 'kind' | 'group'> | Refusal {
  const toId = idOf(table),
    has = (id: string) => table.fields[id] !== undefined,
    heldColors = old.colorBy !== undefined && 'conditions' in old.colorBy ? old.colorBy.conditions : []
  const wanted =
    input.groups ??
    (kind !== 'grid' || input.group === undefined
      ? undefined
      : input.group === null
        ? []
        : [{ field: input.group, down: false }])
  const groups = wanted === undefined ? groupsOf(table, old) : sortsIn(table, wanted),
    fieldOrder = input.fieldOrder === undefined ? old.fieldOrder?.filter(has) : each(input.fieldOrder, toId),
    colorBy =
      input.colorBy === undefined
        ? colorByOf(table, old)
        : colorByIn(base, table, input.colorBy, heldBy(...heldColors.map(({ filter }) => filter))),
    summaries = summariesIn(base, table, input.summaries ?? {}, old)
  if (isRefusal(groups)) return groups
  if (isRefusal(fieldOrder)) return fieldOrder
  if (isRefusal(colorBy)) return colorBy
  if (isRefusal(summaries)) return summaries
  if (new Set(groups.map(({ field }) => field)).size < groups.length)
    return refuse('invalid', 'Group by each field only once')
  const { hideEmptyGroups, rowHeight, frozen, locked } = { ...old, ...input }
  return {
    ...(groups.length === 0 ? {} : { groups }),
    ...(hideEmptyGroups === true ? { hideEmptyGroups } : {}),
    ...(rowHeight === undefined ? {} : { rowHeight }),
    ...(colorBy === undefined ? {} : { colorBy }),
    ...(Object.keys(summaries).length === 0 ? {} : { summaries }),
    ...(frozen === undefined ? {} : { frozen }),
    ...(fieldOrder === undefined || fieldOrder.length === 0 ? {} : { fieldOrder: [...new Set(fieldOrder)] }),
    ...(locked === true ? { locked } : {}),
  }
}
function colorByIn(
  base: Base,
  table: Table,
  input: NonNullable<ViewParts['colorBy']> | null,
  held: Held,
): View['colorBy'] | Refusal {
  if (input === null) return undefined
  if ('field' in input) {
    const field = find('field', table.fields, input.field)
    if (isRefusal(field)) return field
    return field.kind === 'choice'
      ? { field: field.id }
      : refuse('invalid', `${field.name} has no colors. Take a field with one choice, or conditions`)
  }
  const conditions = each(input.conditions, ({ filter: given, color, field: key }) => {
    const filter = filterIn(base, table, given, held),
      field = key === undefined ? undefined : idOf(table)(key)
    if (isRefusal(filter)) return filter
    if (isRefusal(field)) return field
    return { filter, color, ...(field === undefined ? {} : { field }) }
  })
  return isRefusal(conditions) ? conditions : { conditions }
}
function summariesIn(
  base: Base,
  table: Table,
  input: NonNullable<ViewParts['summaries']>,
  old: ViewSettings,
): NonNullable<View['summaries']> | Refusal {
  const summaries = Object.fromEntries(
    fieldsOf(table).flatMap((field) => {
      const kind = summaryIn(base, table, old, field)
      return kind === undefined ? [] : [[field.id, kind]]
    }),
  )
  for (const [key, kind] of Object.entries(input)) {
    const field = find('field', table.fields, key)
    if (isRefusal(field)) return field
    const fitting = summariesFor(base, table, field)
    if (kind === null) delete summaries[field.id]
    else if (fitting.includes(kind)) summaries[field.id] = kind
    else return refuse('invalid', `${field.name} has no ${kind}. It has ${fitting.join(', ')}`)
  }
  return summaries
}
const lockedView = ({ name }: View): Refusal =>
  refuse('not_allowed', `The view "${name}" is locked. An editor has to unlock it first`)

/** Refuses to change what is somebody else's. An owner of the base can clear up after people who are gone. */
const notYours = ({ name, owner }: View, { by, isOwner }: Context): Refusal | undefined =>
  owner === undefined || owner === by || isOwner
    ? undefined
    : refuse('not_allowed', `"${name}" is somebody's personal view. Duplicate it to have your own`)
const isLastShared = (table: Table, view: View): boolean =>
  view.owner === undefined && !Object.values(table.views).some((one) => one !== view && one.owner === undefined)
const lastShared = refuse('invalid', 'A table keeps at least one view for everyone')

export const viewEdits = [
  edit(
    {
      name: 'addView',
      says: 'Add a way to look at a table: a grid, kanban, calendar, timeline, gallery, gantt, list, chart or map',
      example: { table: 'People', name: 'Pipeline', kind: 'kanban', group: 'Stage' },
    },
    { id: ownId, table: tableKey, name, kind: Schema.Literals(viewKinds).pipe(withDefault('grid')), ...viewParts },
    (puts, { id: given, table: tableName, name, kind, ...input }, context) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      const views = inOrder(table.views)
      if (views.length >= 100) return refuse('too_large', 'A table has at most 100 views')
      const id = idFor(given, viewId, 'v_', table.views, context)
      if (isRefusal(id)) return id
      // A new gallery shows pictures at once. Null leaves them out.
      const cover = kind === 'gallery' ? fieldsOf(table).find((field) => field.kind === 'files')?.id : undefined
      const view = viewIn(
        puts.base,
        table,
        { id, name, kind, order: last(views) },
        {
          cover,
          ...viewGuess(table, kind),
          ...(input.below ? { parent: null } : input.parent ? { below: null } : {}),
          ...input,
        },
      )
      if (isRefusal(view)) return view
      const settings = settingsIn(puts.base, table, kind, input)
      if (isRefusal(settings)) return settings
      puts.set(`tables/${table.id}/views/${id}`, {
        ...view,
        ...settings,
        ...(input.personal === true ? { owner: context.by } : {}),
      })
      return undefined
    },
  ),
  edit(
    {
      name: 'changeView',
      says: 'Rename, move, filter, sort, set up, lock or unlock a view. What is not named stays as it is',
      example: {
        table: 'People',
        view: 'All records',
        filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
        sorts: [{ field: 'Name', down: false }],
        groups: [{ field: 'Stage', down: false }],
        rowHeight: 'medium',
        colorBy: { field: 'Stage' },
        summaries: { Name: 'filled' },
      },
    },
    { table: tableKey, view: key, name: Schema.optional(name), before, ...viewParts },
    (puts, { table: tableName, view: viewName, name, before: target, personal, ...input }, context) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      const old = find('view', table.views, viewName)
      if (isRefusal(old)) return old
      const no = notYours(old, context)
      if (no !== undefined) return no
      if (old.locked === true && input.locked !== false) return lockedView(old)
      if (personal === true && isLastShared(table, old)) return lastShared
      const owner = personal === undefined ? old.owner : personal ? (old.owner ?? context.by) : undefined
      const orders = target === undefined ? undefined : placeBefore(inOrder(table.views), [old.id], target)
      if (isRefusal(orders)) return orders
      for (const [id, order] of orders ?? []) if (id !== old.id) puts.set(`tables/${table.id}/views/${id}/order`, order)
      const { id, kind, filter, sorts, group, start, end, cover } = old,
        // What a deleted field left behind goes with the next change.
        has = (field: string) => table.fields[field] !== undefined
      const kept = {
        ...(filter === undefined ? {} : { filter }),
        sorts: sorts.filter((sort) => has(sort.field)),
        hidden: old.hidden.filter(has),
        widths: old.widths,
        ...(group !== undefined && has(group) && fitsLane(kind, table.fields[group]) ? { group } : {}),
        ...(start !== undefined && has(start) ? { start } : {}),
        ...(end !== undefined && has(end) ? { end } : {}),
        ...(cover !== undefined && table.fields[cover]?.kind === 'files' ? { cover } : {}),
        ...keptExtras(puts.base, table, old, input),
      }
      const view = viewIn(
        puts.base,
        table,
        { id, kind, name: name ?? old.name, order: orders?.get(id) ?? old.order },
        { ...kept, ...input },
        heldBy(filter),
      )
      if (isRefusal(view)) return view
      const settings = settingsIn(puts.base, table, kind, input, old)
      if (isRefusal(settings)) return settings
      puts.set(`tables/${table.id}/views/${id}`, {
        ...view,
        ...settings,
        // A chart that lost a field says so until somebody sets it up again.
        ...(old.chart === undefined || input.chart !== undefined ? {} : { chart: old.chart }),
        ...(owner === undefined ? {} : { owner }),
      })
      return undefined
    },
  ),
  edit(
    {
      name: 'duplicateView',
      says: 'Make a copy of a view with all its settings. The copy is not locked',
      example: { table: 'People', view: 'Pipeline', name: 'My pipeline' },
    },
    { id: ownId, table: tableKey, view: key, name: Schema.optional(name) },
    (puts, { id: given, table: tableName, view: viewName, name }, context) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      const old = find('view', table.views, viewName)
      if (isRefusal(old)) return old
      const views = inOrder(table.views)
      if (views.length >= 100) return refuse('too_large', 'A table has at most 100 views')
      const id = idFor(given, viewId, 'v_', table.views, context)
      if (isRefusal(id)) return id
      const orders = placeBefore(views, [id], views[views.indexOf(old) + 1]?.id ?? null)
      if (isRefusal(orders)) return orders
      for (const [one, order] of orders) if (one !== id) puts.set(`tables/${table.id}/views/${one}/order`, order)
      const names = new Set(views.map(({ name }) => name.toLowerCase())),
        wanted = `${old.name.slice(0, 180)} copy`
      let free = wanted
      for (let count = 2; names.has(free.toLowerCase()); count++) free = `${wanted} ${count}`
      const { locked: _locked, ...copy } = old
      puts.set(`tables/${table.id}/views/${id}`, {
        ...copy,
        ...(old.owner === undefined ? {} : { owner: context.by }),
        id,
        name: name ?? free,
        order: orders.get(id) ?? last(views),
      })
      return undefined
    },
  ),
  edit(
    { name: 'deleteView', says: 'Delete a view. Its records stay', example: { table: 'People', view: 'Pipeline' } },
    { table: tableKey, view: key },
    (puts, input, context) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const view = find('view', table.views, input.view)
      if (isRefusal(view)) return view
      const no = notYours(view, context)
      if (no !== undefined) return no
      if (view.locked === true) return lockedView(view)
      if (Object.keys(table.views).length === 1) return refuse('invalid', 'A table keeps at least one view')
      if (isLastShared(table, view)) return lastShared
      puts.set(`tables/${table.id}/views/${view.id}`, null)
      return undefined
    },
  ),
]
