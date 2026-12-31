/** Pages: dashboards, app pages and what is on them. */
import { Schema } from 'effect'
import { rulesIn } from '../filters.ts'
import {
  type Base,
  chartKinds,
  color,
  type Dashboard,
  dashboardId,
  inOrder,
  name,
  pageIcons,
  type Widget,
  widgetId,
} from '../model.ts'
import { isRefusal, type Refusal, refuse, roles } from '../refusal.ts'
import { list, text, trimmedText, whole, withDefault } from '../schema.ts'
import { type Json, same } from '../tree.ts'
import { find } from '../values.ts'
import { chartIn, chartParts, chartSays, partsOfChart, strangePart } from './chart-parts.ts'
import { deleting } from './deleting.ts'
import {
  before,
  type Context,
  each,
  edit,
  idFor,
  key,
  last,
  ownId,
  type Puts,
  placeBefore,
  tableIn,
  tableKey,
} from './edit.ts'
import {
  buttonIn,
  formWidgetIn,
  namedFields,
  type PageInput,
  pageParts,
  partsOfPage,
  reviewIn,
  withFollows,
} from './page-widgets.ts'
import { filterIn, filterInput, type Held, heldBy, sortInput, sortsIn } from './rules.ts'

const placeInput = Schema.Struct({
  x: whole(0, 11),
  y: whole(0, 10_000),
  w: whole(2, 12),
  h: whole(2, 30),
})
const widgetInput = Schema.Struct({
  id: Schema.optional(widgetId),
  title: text(200),
  kind: Schema.Literals([...chartKinds, 'text', 'header', 'button', 'review', 'form']).annotate({
    description: `${chartSays}. list shows records. header is the top of a page. button does something, form adds a record, and review goes through records one by one`,
  }),
  table: Schema.optional(tableKey).annotate({ description: 'Every kind but text, header and button needs one' }),
  filter: Schema.optional(Schema.NullOr(filterInput)),
  ...chartParts,
  sorts: Schema.optional(list(sortInput, 10)).annotate({ description: 'list and review: the order' }),
  text: Schema.optional(text(20_000)).annotate({
    description: 'text: Markdown. header and button: a line below the title',
  }),
  extension: Schema.optional(text(100, 1)).annotate({
    description: 'text: the ID of an extension of the page that draws this instead. The text shows where it is missing',
  }),
  ...pageParts,
  wide: Schema.Boolean.pipe(withDefault(false)),
  place: Schema.optional(Schema.NullOr(placeInput)).annotate({
    description: 'Where it stands on a grid of 12 columns, and its size. Widgets move up into free room',
  }),
})
type WidgetInput = typeof widgetInput.Type
type WidgetPart = Exclude<
  keyof WidgetInput,
  'id' | 'title' | 'kind' | 'table' | 'filter' | 'measure' | 'wide' | 'place'
>
/** What can be set for each kind of widget, besides what they all have. */
export const widgetParts: Readonly<Record<Widget['kind'], readonly WidgetPart[]>> = {
  ...(Object.fromEntries(
    Object.entries(partsOfChart).map(([kind, parts]) => [kind, [...parts, 'follows']]),
  ) as unknown as Record<keyof typeof partsOfChart, readonly WidgetPart[]>),
  list: ['fields', 'sorts', 'top', 'follows'],
  text: ['text', 'extension'],
  ...partsOfPage,
}
function widgetIn(base: Base, input: WidgetInput, context: Context, held: Held): Widget | Refusal {
  const { id, title, kind, table: tableName, filter: rules, wide, place, measure: _measure, ...parts } = input,
    said = title === '' ? `The ${kind}` : `"${title}"`
  const about = { id: id ?? context.id('g_'), title, wide, ...(place ? { place } : {}) }
  const strange = strangePart(said, kind, widgetParts[kind], parts)
  if (strange !== undefined) return strange
  const { text } = input
  if (kind === 'text')
    return { ...about, kind, text: text ?? '', ...(input.extension ? { extension: input.extension } : {}) }
  if (kind === 'header')
    return text !== undefined && text.length > 2_000
      ? refuse('too_large', 'The text of a header has at most 2000 characters')
      : { ...about, kind, ...(text ? { text } : {}), ...(input.color ? { color: input.color } : {}) }
  if (kind === 'button') return buttonIn(base, about, input)
  if (tableName === undefined) return refuse('invalid', `${said} needs a table`)
  const table = tableIn(base, tableName)
  if (isRefusal(table)) return table
  if (kind === 'form') return formWidgetIn(base, table, about, input)
  const filter = rules === undefined || rules === null ? undefined : filterIn(base, table, rules, held),
    sorts = input.sorts === undefined ? undefined : sortsIn(table, input.sorts)
  if (isRefusal(filter)) return filter
  if (isRefusal(sorts)) return sorts
  const shown = {
    ...(rulesIn(filter).length === 0 ? {} : { filter }),
    ...(sorts === undefined ? {} : { sorts }),
  }
  if (kind === 'review') return reviewIn(base, table, about, input, shown)
  const chart = chartIn(table, kind, input, said),
    fields = input.fields === undefined ? undefined : namedFields(table, input.fields, 'list', [])
  if (isRefusal(chart)) return chart
  if (isRefusal(fields)) return fields
  return {
    ...about,
    kind,
    table: table.id,
    ...shown,
    ...chart,
    ...(fields === undefined ? {} : { fields: fields.map(({ field }) => field.id) }),
  }
}
/** A widget sent back as it was stays, even when a field it needs is gone. Only its place may differ. */
function widgetsIn(base: Base, inputs: readonly WidgetInput[], old: readonly Widget[], context: Context) {
  const held = heldBy(...old.map((one) => ('filter' in one ? one.filter : undefined))),
    follows = new Map<string, NonNullable<PageInput['follows']>>()
  const widgets = each(inputs, (input) => {
    const { place: _to, ...now } = input,
      was = old.find(({ id }) => id === input.id)
    if (was !== undefined) {
      const { place: _from, ...before } = was
      if (same(now as unknown as Json, before as unknown as Json))
        return input.place ? { ...before, place: input.place } : before
    }
    const widget = widgetIn(base, input, context, held)
    if (!isRefusal(widget) && input.follows) follows.set(widget.id, input.follows)
    return widget
  })
  if (isRefusal(widgets)) return widgets
  return new Set(widgets.map(({ id }) => id)).size === widgets.length
    ? withFollows(base, widgets, follows)
    : refuse('invalid', 'Two widgets have the same ID')
}
const pageSettings = {
  icon: Schema.optional(Schema.NullOr(Schema.Literals(pageIcons))),
  group: Schema.optional(Schema.NullOr(trimmedText(60))).annotate({
    description: 'Pages of one group stand together under its name',
  }),
  role: Schema.optional(Schema.NullOr(Schema.Literals(roles))).annotate({
    description:
      'The lowest role the page is for. Others do not see it in their list. It is no permission: anyone who has the base can read what is in it',
  }),
}
/** What was set before, with what is given in its place. Null and an empty text take a setting away. */
const settingsOfPage = (
  given: { readonly [Part in keyof typeof pageSettings]?: (typeof pageSettings)[Part]['Type'] | undefined },
  old: Partial<Dashboard> = {},
): Partial<Dashboard> => {
  const [icon, group, role] = [
    given.icon === undefined ? old.icon : given.icon,
    given.group === undefined ? old.group : given.group,
    given.role === undefined ? old.role : given.role,
  ]
  return { ...(icon ? { icon } : {}), ...(group ? { group } : {}), ...(role ? { role } : {}) }
}
const dashboardFilters = Schema.optional(list(Schema.Struct({ table: tableKey, filter: filterInput }), 100)).annotate({
  description: 'Filters for all widgets of a table at once',
})
/** One filter for each table. Those of a table that is gone go too. */
function wideFiltersIn(base: Base, given: typeof dashboardFilters.Type, old: Dashboard['filters'] = []) {
  const held = heldBy(...old.map(({ filter }) => filter))
  const filters =
    given === undefined
      ? old.filter(({ table }) => base.tables[table] !== undefined)
      : each(given, (one) => {
          const table = tableIn(base, one.table)
          if (isRefusal(table)) return table
          const filter = filterIn(base, table, one.filter, held)
          return isRefusal(filter) ? filter : { table: table.id, filter }
        })
  if (isRefusal(filters)) return filters
  if (new Set(filters.map(({ table }) => table)).size !== filters.length)
    return refuse('invalid', 'Give one filter for each table')
  const kept = filters.filter(({ filter }) => rulesIn(filter).length > 0)
  return kept.length === 0 ? {} : { filters: kept }
}

/** The place of a page before another one. The others make room if they have to. */
function orderIn(
  puts: Puts,
  pages: readonly Pick<Dashboard, 'id' | 'name' | 'order'>[],
  id: string,
  target: string | null = null,
): number | Refusal {
  const orders = placeBefore(pages, [id], target)
  if (isRefusal(orders)) return orders
  for (const [one, order] of orders) if (one !== id) puts.set(`dashboards/${one}/order`, order)
  return orders.get(id) ?? pages.find((page) => page.id === id)?.order ?? 1
}
export const dashboardEdits = [
  edit(
    {
      name: 'addDashboard',
      says: 'Make a page: a dashboard of numbers and charts, or an app page where people go through records, press buttons and fill in forms. In both, widgets stand on a grid of 12 columns',
      example: {
        name: 'New leads',
        icon: 'people',
        group: 'Sales',
        widgets: [
          {
            title: 'Leads',
            kind: 'review',
            table: 'People',
            filter: { rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
            fields: ['Name', { field: 'Deal', edits: true }],
            buttons: [
              { label: 'Approve', color: 'green', values: { Stage: 'Customer' } },
              { label: 'Reject', color: 'red', values: { Stage: 'Lost' } },
            ],
            comments: true,
            place: { x: 0, y: 0, w: 8, h: 10 },
          },
          {
            title: 'Tasks of this lead',
            kind: 'list',
            table: 'Tasks',
            follows: { widget: 'Leads' },
            place: { x: 8, y: 0, w: 4, h: 5 },
          },
          {
            title: 'Add a task',
            kind: 'form',
            table: 'Tasks',
            fields: [{ field: 'Name', required: true }],
            follows: { widget: 'Leads' },
            place: { x: 8, y: 5, w: 4, h: 5 },
          },
          { title: 'Deals', kind: 'gauge', table: 'People', measure: { how: 'sum', field: 'Deal' }, target: 5000 },
        ],
      },
    },
    {
      id: ownId,
      name,
      widgets: list(widgetInput, 50).pipe(withDefault([])),
      filters: dashboardFilters,
      ...pageSettings,
      before,
    },
    (puts, { id: given, name, widgets: input, filters: wide, before: target, ...settings }, context) => {
      const id = idFor(given, dashboardId, 'd_', puts.base.dashboards, context)
      if (isRefusal(id)) return id
      const widgets = widgetsIn(puts.base, input, [], context),
        filters = wideFiltersIn(puts.base, wide)
      if (isRefusal(widgets)) return widgets
      if (isRefusal(filters)) return filters
      const pages = inOrder(puts.base.dashboards),
        order = orderIn(puts, [...pages, { id, name, order: last(pages) }], id, target)
      if (isRefusal(order)) return order
      puts.set(`dashboards/${id}`, { id, name, order, widgets, ...filters, ...settingsOfPage(settings) })
      return undefined
    },
  ),
  edit(
    {
      name: 'changeDashboard',
      says: 'Rename, move, group or filter a page, or replace its widgets with a new list. A widget keeps its ID when sent with it',
      example: {
        dashboard: 'Overview',
        widgets: [
          { title: 'People', kind: 'number', table: 'People' },
          {
            title: 'Send the weekly report',
            kind: 'button',
            text: 'Goes to everyone in sales',
            does: { kind: 'run', workflow: 'Weekly report' },
          },
        ],
      },
    },
    {
      dashboard: key,
      name: Schema.optional(name),
      widgets: Schema.optional(list(widgetInput, 50)),
      filters: dashboardFilters,
      ...pageSettings,
      before,
    },
    (puts, { dashboard, name, widgets: input, filters: wide, before: target, ...settings }, context) => {
      const old = find('dashboard', puts.base.dashboards, dashboard)
      if (isRefusal(old)) return old
      const widgets = input === undefined ? old.widgets : widgetsIn(puts.base, input, old.widgets, context),
        filters = wideFiltersIn(puts.base, wide, old.filters)
      if (isRefusal(widgets)) return widgets
      if (isRefusal(filters)) return filters
      const order = target === undefined ? old.order : orderIn(puts, inOrder(puts.base.dashboards), old.id, target)
      if (isRefusal(order)) return order
      const { filters: _filters, icon: _icon, group: _group, role: _role, ...kept } = old
      puts.set(`dashboards/${old.id}`, {
        ...kept,
        name: name ?? old.name,
        order,
        widgets,
        ...filters,
        ...settingsOfPage(settings, old),
      })
      return undefined
    },
  ),
  deleting('dashboard'),
  edit(
    {
      name: 'setApp',
      says: 'Set how the pages of the base look as an app of their own, at /app/ and the ID of the base: its name, its color, and whether people below editor see the app when they open the base. What is not named stays as it is',
      example: { name: 'Sales desk', color: 'teal', opens: true },
    },
    {
      name: Schema.optional(Schema.NullOr(name)).annotate({ description: 'Null takes the name of the base' }),
      color: Schema.optional(Schema.NullOr(color)),
      opens: Schema.optional(Schema.Boolean),
    },
    (puts, given) => {
      const old = puts.base.app,
        next = {
          name: given.name === undefined ? old?.name : given.name,
          color: given.color === undefined ? old?.color : given.color,
          opens: given.opens ?? old?.opens,
        }
      const app = {
        ...(next.name ? { name: next.name } : {}),
        ...(next.color ? { color: next.color } : {}),
        ...(next.opens === true ? { opens: true } : {}),
      }
      puts.set('app', Object.keys(app).length === 0 ? null : app)
      return undefined
    },
  ),
]
