import { z } from 'zod'

const id = (letter: string) => z.string().regex(new RegExp(`^${letter}_[A-Za-z0-9]{1,60}$`))
export const tableId = id('t')
export const fieldId = id('f')
export const recordId = id('r')
export const viewId = id('v')
export const formId = id('m')
export const dashboardId = id('d')
export const widgetId = id('g')
export const workflowId = id('w')
export const commentId = id('c')
export const optionId = id('o')
export const name = z.string().trim().min(1).max(200)
const order = z.number()

export const colors = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export const color = z.enum(colors)
export const option = z.object({ id: optionId, name, color }).readonly()
export type Option = z.output<typeof option>
export const hows = ['count', 'sum', 'average', 'min', 'max', 'list'] as const
export const how = z.enum(hows)
export type How = z.output<typeof how>
export const numberFormat = z.enum(['plain', 'percent', 'money'])

const about = { id: fieldId, name, order }
const simple = <const Kind extends string>(kind: Kind) => z.object({ ...about, kind: z.literal(kind) }).readonly()
export const field = z.discriminatedUnion('kind', [
  simple('text'),
  simple('long'),
  simple('email'),
  simple('url'),
  simple('phone'),
  simple('checkbox'),
  simple('rating'),
  z
    .object({
      ...about,
      kind: z.literal('number'),
      format: numberFormat,
      decimals: z.int().min(0).max(8),
      symbol: z.string().max(5),
    })
    .readonly(),
  z.object({ ...about, kind: z.literal('date'), time: z.boolean() }).readonly(),
  z.object({ ...about, kind: z.literal('choice'), options: z.array(option).max(500).readonly() }).readonly(),
  z.object({ ...about, kind: z.literal('choices'), options: z.array(option).max(500).readonly() }).readonly(),
  // A link shows in both tables. Only one of the two fields holds it, and the other is worked out from that.
  z.object({ ...about, kind: z.literal('link'), table: tableId, mirror: fieldId, holds: z.boolean() }).readonly(),
  z.object({ ...about, kind: z.literal('rollup'), link: fieldId, field: fieldId, how }).readonly(),
  // Fields inside a formula are written as {f_...}.
  z.object({ ...about, kind: z.literal('formula'), formula: z.string().max(2_000) }).readonly(),
  simple('counter'),
  simple('madeAt'),
  simple('madeBy'),
])
export type Field = z.output<typeof field>
export type Kind = Field['kind']
export type FieldOf<K extends Kind> = Extract<Field, { readonly kind: K }>
export const kinds = field.options.map((one) => one.unwrap().shape.kind.value) as readonly Kind[]
/** Nobody types into these. They are worked out from the rest. */
export const isWorkedOut = (field: Field): boolean =>
  field.kind === 'rollup' ||
  field.kind === 'formula' ||
  field.kind === 'counter' ||
  field.kind === 'madeAt' ||
  field.kind === 'madeBy'

export const value = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).readonly()])
export type Value = z.output<typeof value>
export const record = z
  .object({
    id: recordId,
    order,
    number: z.int(),
    at: z.string(),
    by: z.string(),
    values: z.record(fieldId, value).readonly(),
  })
  .readonly()
export type Row = z.output<typeof record>

export const tests = [
  'is',
  'isNot',
  'contains',
  'containsNot',
  'more',
  'less',
  'atLeast',
  'atMost',
  'anyOf',
  'empty',
  'filled',
] as const
export const rule = z
  .object({ field: fieldId, test: z.enum(tests), value: value.optional() })
  .readonly()
export type Rule = z.output<typeof rule>
export const filter = z.object({ match: z.enum(['all', 'any']), rules: z.array(rule).max(50).readonly() }).readonly()
export type Filter = z.output<typeof filter>
export const sort = z.object({ field: fieldId, down: z.boolean() }).readonly()
export type Sort = z.output<typeof sort>
export const viewKinds = ['grid', 'kanban', 'calendar', 'timeline', 'gallery'] as const
export const view = z
  .object({
    id: viewId,
    name,
    order,
    kind: z.enum(viewKinds),
    filter: filter.optional(),
    sorts: z.array(sort).max(10).readonly(),
    hidden: z.array(fieldId).readonly(),
    /** Grid: the field that makes the groups. Kanban: the choice of each lane. */
    group: fieldId.optional(),
    /** Calendar and timeline: the dates that place a record. */
    start: fieldId.optional(),
    end: fieldId.optional(),
    widths: z.record(fieldId, z.number()).readonly(),
  })
  .readonly()
export type View = z.output<typeof view>
export const table = z
  .object({
    id: tableId,
    name,
    order,
    fields: z.record(fieldId, field).readonly(),
    records: z.record(recordId, record).readonly(),
    views: z.record(viewId, view).readonly(),
  })
  .readonly()
export type Table = z.output<typeof table>

export const question = z
  .object({
    field: fieldId,
    label: z.string().max(300).optional(),
    help: z.string().max(1_000).optional(),
    required: z.boolean(),
    /** Asked only when the answers so far pass this. */
    when: rule.optional(),
  })
  .readonly()
export const form = z
  .object({
    id: formId,
    name,
    order,
    table: tableId,
    intro: z.string().max(5_000),
    thanks: z.string().max(1_000),
    open: z.boolean(),
    questions: z.array(question).max(200).readonly(),
  })
  .readonly()
export type Form = z.output<typeof form>

export const measure = z.object({ how: how.exclude(['list']), field: fieldId.optional() }).readonly()
export type Measure = z.output<typeof measure>
export const widget = z
  .object({
    id: widgetId,
    title: z.string().max(200),
    kind: z.enum(['number', 'bars', 'line', 'pie']),
    table: tableId,
    filter: filter.optional(),
    by: fieldId.optional(),
    measure,
    wide: z.boolean(),
  })
  .readonly()
export type Widget = z.output<typeof widget>
export const dashboard = z
  .object({ id: dashboardId, name, order, widgets: z.array(widget).max(50).readonly() })
  .readonly()
export type Dashboard = z.output<typeof dashboard>

/** What a workflow writes: a value, a copy of a field of the record that set it off, or that record itself. */
export const written = z.union([
  z.object({ value }).readonly(),
  z.object({ from: fieldId }).readonly(),
  z.object({ record: z.literal(true) }).readonly(),
])
export type Written = z.output<typeof written>
const writes = z.record(fieldId, written).readonly()
export const step = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('set'), values: writes }).readonly(),
  z.object({ kind: z.literal('add'), table: tableId, values: writes }).readonly(),
  z.object({ kind: z.literal('send'), url: z.url({ protocol: /^https?$/ }).max(2_000) }).readonly(),
])
export type Step = z.output<typeof step>
export const workflow = z
  .object({
    id: workflowId,
    name,
    order,
    on: z.boolean(),
    table: tableId,
    /** added: a record is new. matches: a record comes to pass the filter. submitted: somebody sent a form. */
    when: z.enum(['added', 'matches', 'submitted']),
    filter: filter.optional(),
    steps: z.array(step).max(20).readonly(),
  })
  .readonly()
export type Workflow = z.output<typeof workflow>

export const comment = z
  .object({
    id: commentId,
    table: tableId,
    record: recordId,
    by: z.string(),
    byName: z.string(),
    at: z.string(),
    text: z.string().trim().min(1).max(10_000),
    done: z.boolean(),
  })
  .readonly()
export type Comment = z.output<typeof comment>

export const base = z
  .object({
    tables: z.record(tableId, table).readonly(),
    forms: z.record(formId, form).readonly(),
    dashboards: z.record(dashboardId, dashboard).readonly(),
    workflows: z.record(workflowId, workflow).readonly(),
    comments: z.record(commentId, comment).readonly(),
  })
  .readonly()
export type Base = z.output<typeof base>
export const emptyBase: Base = { tables: {}, forms: {}, dashboards: {}, workflows: {}, comments: {} }

const lists = new WeakMap<object, readonly unknown[]>()
/** Things in the order people gave them. */
export function inOrder<Item extends { readonly id: string; readonly order: number }>(
  items: Readonly<Record<string, Item>>,
): readonly Item[] {
  let list = lists.get(items) as readonly Item[] | undefined
  if (list === undefined) {
    list = Object.values(items).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
    lists.set(items, list)
  }
  return list
}
export const fieldsOf = (table: Table): readonly Field[] => inOrder(table.fields)
export const recordsOf = (table: Table): readonly Row[] => inOrder(table.records)
/** The field that names a record: the first one. */
export const nameField = (table: Table): Field | undefined => fieldsOf(table)[0]
