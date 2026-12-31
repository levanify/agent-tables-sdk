import { Schema } from 'effect'
import { roles } from './refusal.ts'
import {
  byTag,
  dropping,
  type Fields,
  int,
  isoDateTime,
  list,
  recordOf,
  text,
  trimmedText,
  urlOf,
  whole,
  without,
} from './schema.ts'

const id = (letter: string) => Schema.String.check(Schema.isPattern(new RegExp(`^${letter}_[A-Za-z0-9]{1,60}$`)))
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
export const fileId = id('x')
export const stepId = id('s')
export const templateId = id('e')
export const baselineId = id('b')
export const name = trimmedText(200, 1)
const order = Schema.Finite

export const colors = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export const color = Schema.Literals(colors)
export type Color = typeof color.Type
export const option = Schema.Struct({ id: optionId, name, color })
export type Option = typeof option.Type
export const hows = ['count', 'sum', 'average', 'min', 'max', 'list'] as const
export const how = Schema.Literals(hows)
export type How = typeof how.Type
/** A rollup can take together more than a dashboard does. */
export const rollupHows = [...hows, 'median', 'range', 'unique', 'filled', 'all', 'any', 'joined'] as const
export const rollupHow = Schema.Literals(rollupHows)
export type RollupHow = typeof rollupHow.Type
export const numberFormat = Schema.Literals(['plain', 'percent', 'money'])
export const ratingIcons = ['star', 'heart', 'dot', 'flag'] as const
export const barcodes = ['qr', 'code128', 'code39', 'ean13', 'ean8', 'upca'] as const
export const dateLooks = ['iso', 'local', 'dmy', 'mdy'] as const

export const value = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Array(Schema.String).annotate({ readOnly: true }),
])
export type Value = typeof value.Type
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
  'noneOf',
  'allOf',
  'startsWith',
  'endsWith',
  'between',
  'hasPoint',
  'noPoint',
  'near',
] as const
export const rule = Schema.Struct({
  field: fieldId,
  test: Schema.Literals(tests),
  value: Schema.optional(value),
  /** The other end of "between", and the kilometres of "near". */
  to: Schema.optional(value),
})
export type Rule = typeof rule.Type
/** Rules, and groups that have rules and an "all" or "any" of their own. */
export interface Filter {
  readonly match: 'all' | 'any'
  readonly rules: readonly Rule[]
  readonly groups?: readonly Filter[] | undefined
}
const filterParts = { match: Schema.Literals(['all', 'any']), rules: list(rule, 50) }
const withGroups = (group: Schema.Codec<Filter>): Schema.Codec<Filter> =>
  Schema.Struct({ ...filterParts, groups: Schema.optional(list(group, 20)) })
// Three levels: the filter, its groups, and the groups in those.
export const filter = withGroups(withGroups(Schema.Struct(filterParts)))

const about = {
  id: fieldId,
  name,
  order,
  description: Schema.optional(text(2_000)),
  /** Filled by the source of the table, so nobody here writes it. */
  synced: Schema.optional(Schema.Literal(true)),
}
/** What a new record starts with. A date can also be "today+7", and people "me", who is whoever makes the record. */
const start = { default: Schema.optional(value) }
/** No two records may have the same. */
const sole = { unique: Schema.optional(Schema.Boolean) }
/**
 * A language model writes the value from the fields that the prompt names as {f_...}: when somebody asks for
 * it, or also by itself when one of them changes.
 */
export const aiWhens = ['hand', 'changed'] as const
const aiSetting = Schema.Struct({ prompt: text(20_000), when: Schema.Literals(aiWhens) })
export type AiSetting = typeof aiSetting.Type
const helped = { ai: Schema.optional(aiSetting) }
/** Which linked records count. Without it, all of them. */
const counting = { filter: Schema.optional(filter) }
/** The fields whose changes count. Without it, all of them. */
const watching = { fields: Schema.optional(list(fieldId, 200)) }
export const mostPairs = 3
const simple = <const Kind extends string, Parts extends Fields = Record<never, never>>(
  kind: Kind,
  parts: Parts = {} as Parts,
) => Schema.Struct({ ...about, ...parts, kind: Schema.Literal(kind) })
export const field = byTag('kind', [
  simple('text', { ...start, ...sole, ...helped }),
  /** Rich text is kept as Markdown. */
  simple('long', { ...start, ...helped, rich: Schema.optional(Schema.Boolean) }),
  simple('email', { ...start, ...sole }),
  simple('url', { ...start, ...sole }),
  simple('phone', { ...start, ...sole }),
  simple('checkbox', { ...start, ...helped }),
  /** Out of 5 stars, unless it says otherwise. */
  simple('rating', {
    ...start,
    most: Schema.optional(whole(1, 10)),
    icon: Schema.optional(Schema.Literals(ratingIcons)),
  }),
  Schema.Struct({
    ...about,
    kind: Schema.Literal('number'),
    format: numberFormat,
    decimals: whole(0, 8),
    symbol: text(5),
    /** Thousands are set apart, as in 1,200, unless this is false. */
    grouped: Schema.optional(Schema.Boolean),
    /** Shows a percentage as a bar. */
    bar: Schema.optional(Schema.Boolean),
    lowest: Schema.optional(Schema.Finite),
    highest: Schema.optional(Schema.Finite),
    ...start,
    ...sole,
    ...helped,
  }),
  Schema.Struct({
    ...about,
    kind: Schema.Literal('date'),
    time: Schema.Boolean,
    /** How people see it. It is kept, and agents read it, as 2026-01-31. */
    look: Schema.optional(Schema.Literals(dateLooks)),
    /** Hours up to 12 with am and pm. */
    half: Schema.optional(Schema.Boolean),
    ...start,
    ...helped,
  }),
  Schema.Struct({ ...about, kind: Schema.Literal('choice'), options: list(option, 500), ...start, ...helped }),
  Schema.Struct({ ...about, kind: Schema.Literal('choices'), options: list(option, 500), ...start, ...helped }),
  // A link shows in both tables. Only one of the two fields holds it, and the other is worked out from that.
  Schema.Struct({
    ...about,
    kind: Schema.Literal('link'),
    table: tableId,
    mirror: fieldId,
    holds: Schema.Boolean,
    /** Takes one record. Records that linked to several before keep them until they are written again. */
    single: Schema.optional(Schema.Boolean),
    /** Which records the picker offers. It guides people and is not a check. */
    filter: Schema.optional(filter),
  }),
  Schema.Struct({
    ...about,
    kind: Schema.Literal('rollup'),
    link: fieldId,
    field: fieldId,
    how: rollupHow,
    ...counting,
  }),
  Schema.Struct({ ...about, kind: Schema.Literal('lookup'), link: fieldId, field: fieldId, ...counting }),
  // Fields inside a formula are written as {f_...}.
  Schema.Struct({ ...about, kind: Schema.Literal('formula'), formula: text(2_000) }),
  // Each file is one text in the list, as `packFile` in files.ts writes it.
  simple('files'),
  simple('counter', { prefix: Schema.optional(text(20)), digits: Schema.optional(whole(1, 12)) }),
  simple('madeAt'),
  simple('madeBy'),
  /** The IDs of people, also when only one fits. */
  simple('person', { many: Schema.Boolean, ...start }),
  simple('changedAt', watching),
  simple('changedBy', watching),
  /** Seconds. */
  simple('duration', { seconds: Schema.Boolean, ...start }),
  simple('barcode', { code: Schema.Literals(barcodes) }),
  // The address is a formula. A record gets a button only where it comes out as http or https.
  simple('button', { label: text(100), address: text(2_000) }),
  /** One text: an address, a point, or both as in "Office (1.3521, 103.8198)". places.ts reads it. */
  simple('location', start),
  /** A name that was typed, or lines that were drawn, as signatures.ts writes them. */
  simple('signature'),
  // Shows what records of another table have, found by equal values and not by a link.
  simple('match', {
    table: tableId,
    pairs: list(Schema.Struct({ here: fieldId, there: fieldId }), mostPairs, 1),
    field: fieldId,
    /** How the values are taken together. Without it each shows by itself, as in a lookup. */
    how: Schema.optional(rollupHow),
    ...counting,
  }),
])
export type Field = typeof field.Type
export type Kind = Field['kind']
export type FieldOf<K extends Kind> = Extract<Field, { readonly kind: K }>
export const kinds = field.members.map(({ fields }) => fields.kind.literal)
/** Nobody types into these. They are worked out from the rest. */
export const isWorkedOut = (field: Field): boolean =>
  field.kind === 'rollup' ||
  field.kind === 'lookup' ||
  field.kind === 'match' ||
  field.kind === 'formula' ||
  field.kind === 'button' ||
  field.kind === 'counter' ||
  field.kind === 'madeAt' ||
  field.kind === 'madeBy' ||
  field.kind === 'changedAt' ||
  field.kind === 'changedBy'
/** Whether people, agents and workflows write its values. */
export const canType = (field: Field): boolean => !isWorkedOut(field) && field.synced !== true
/** A field that shows what other records have. */
export type Taking = FieldOf<'rollup' | 'lookup' | 'match'>
export const takesFrom = (field: Field): field is Taking =>
  field.kind === 'rollup' || field.kind === 'lookup' || field.kind === 'match'
/** How it takes the values together. Undefined if it shows each by itself, or takes nothing from elsewhere. */
export const howOf = (field: Field): RollupHow | undefined =>
  field.kind === 'rollup' || field.kind === 'match' ? field.how : undefined
/** Whether it shows each value of other records by itself. */
export const showsEach = (field: Field): field is FieldOf<'lookup' | 'match'> =>
  field.kind === 'lookup' || (field.kind === 'match' && field.how === undefined)
/** Whether a form can ask for it. People outside do not see the people that could be picked. */
export const canAsk = (field: Field): boolean => !isWorkedOut(field) && field.kind !== 'person'

const stamp = Schema.Struct({ at: Schema.String, by: Schema.String })
export const record = Schema.Struct({
  id: recordId,
  order,
  number: int,
  at: Schema.String,
  /** The ID of the person who made it, or the name of the agent, form or workflow. */
  by: Schema.String,
  /** The ID of the person whose agent made it, where `by` has only the name of the agent. */
  maker: Schema.optional(Schema.String),
  values: recordOf(fieldId, value),
  /** The last change of any value, and of each field that a "last changed" field watches. */
  changed: Schema.optional(stamp),
  stamps: Schema.optional(recordOf(fieldId, stamp)),
  /** A print of each value that AI wrote. Once the value is another one, somebody else wrote it. */
  ai: Schema.optional(recordOf(fieldId, Schema.String)),
})
export type Row = typeof record.Type

export const sort = Schema.Struct({ field: fieldId, down: Schema.Boolean })
export type Sort = typeof sort.Type
export const measure = Schema.Struct({ how: Schema.Literals(without(hows, ['list'])), field: Schema.optional(fieldId) })
export type Measure = typeof measure.Type
export const periods = ['day', 'week', 'month', 'quarter', 'year'] as const
export const period = Schema.Literals(periods)
export type Period = typeof period.Type
/** Bars lie on their side and columns stand up. */
export const chartKinds = [
  'number',
  'bars',
  'columns',
  'line',
  'area',
  'pie',
  'donut',
  'scatter',
  'pivot',
  'list',
  'radar',
  'funnel',
  'treemap',
  'sankey',
  'gauge',
  'heatmap',
  'waterfall',
  'combined',
] as const
export const sortedBy = Schema.Literals(['given', 'largest', 'smallest'])
const chartParts = {
  by: Schema.optional(fieldId),
  /** A second field that splits each bar, line or row again. */
  split: Schema.optional(fieldId),
  /** Bars and columns: the parts of one bar on top of each other instead of side by side. */
  stacked: Schema.optional(Schema.Boolean),
  /** Takes the dates of one period together. */
  every: Schema.optional(period),
  sort: Schema.optional(sortedBy),
  /** Shows only the first ones. */
  top: Schema.optional(whole(1, 200)),
  measure,
  /** Combined: what the line shows, over the columns of the measure. */
  line: Schema.optional(measure),
  /** Scatter: the fields that place a record. */
  x: Schema.optional(fieldId),
  y: Schema.optional(fieldId),
  target: Schema.optional(Schema.Finite),
  /** Number: counts only this period of a date field, and says how the one before it was. */
  compare: Schema.optional(Schema.Struct({ field: fieldId, every: period })),
}
/** A chart of the records of a view. A list of them is a view of its own. */
export const viewChart = Schema.Struct({ kind: Schema.Literals(without(chartKinds, ['list'])), ...chartParts })
export type ViewChart = typeof viewChart.Type

export const rowHeights = ['short', 'medium', 'tall', 'extraTall'] as const
/** What a column comes to, under the grid and in the headings of its groups. */
export const summaryKinds = [
  'empty',
  'filled',
  'unique',
  'percentEmpty',
  'percentFilled',
  'percentUnique',
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
  'deviation',
  'earliest',
  'latest',
  'checked',
  'unchecked',
  'percentChecked',
] as const
export type SummaryKind = (typeof summaryKinds)[number]
/** The option of a choice field, or conditions where the first that a record passes counts. */
export const colorBy = Schema.Union([
  Schema.Struct({ field: fieldId }),
  Schema.Struct({
    conditions: list(Schema.Struct({ filter, color, field: Schema.optional(fieldId) }), 20),
  }),
])
export type ColorBy = typeof colorBy.Type
export const viewKinds = ['grid', 'kanban', 'calendar', 'timeline', 'gallery', 'gantt', 'list', 'chart', 'map'] as const
export const scales = ['day', 'week', 'month', 'quarter', 'year', 'list'] as const
export type Scale = (typeof scales)[number]
/** What happens to the records that wait for one that moves: nothing, only what is needed, or the gap stays. */
export const pushes = ['never', 'overlap', 'keep'] as const
export type Push = (typeof pushes)[number]
export const view = Schema.Struct({
  id: viewId,
  name,
  order,
  kind: Schema.Literals(viewKinds),
  filter: Schema.optional(filter),
  sorts: list(sort, 10),
  hidden: Schema.Array(fieldId),
  /** Kanban: the choice of each lane. Grids saved before `groups` have their one group here. */
  group: Schema.optional(fieldId),
  /** Calendar and timeline: the dates that place a record. */
  start: Schema.optional(fieldId),
  end: Schema.optional(fieldId),
  /** Gallery and kanban: the files whose first picture is on the card. */
  cover: Schema.optional(fieldId),
  widths: recordOf(fieldId, Schema.Finite),
  /** Grid: groups in groups, the outermost first. */
  groups: Schema.optional(list(sort, 3)),
  hideEmptyGroups: Schema.optional(Schema.Boolean),
  rowHeight: Schema.optional(Schema.Literals(rowHeights)),
  colorBy: Schema.optional(colorBy),
  summaries: Schema.optional(recordOf(fieldId, Schema.Literals(summaryKinds))),
  /** How many of the first columns stay while the rest scrolls. One, if it is not said. */
  frozen: Schema.optional(whole(0, 200)),
  /** Fields in the order of this view. Those that are missing follow in the order of the table. */
  fieldOrder: Schema.optional(Schema.Array(fieldId)),
  /** Whose personal view it is. Nobody else gets it. */
  owner: Schema.optional(text(100)),
  /** Nobody changes the view until it is unlocked. */
  locked: Schema.optional(Schema.Boolean),
  /** Calendar, timeline and gantt: how much time it shows when it opens. */
  scale: Schema.optional(Schema.Literals(scales)),
  /** Kanban: the number that is added up for each lane. */
  total: Schema.optional(fieldId),
  /** Gantt: the link of the table to itself with the records that have to end before this one starts. */
  after: Schema.optional(fieldId),
  /** Gantt: the number that says how much is done. */
  progress: Schema.optional(fieldId),
  /** Gantt: moving a record skips Saturdays and Sundays. */
  workdays: Schema.optional(Schema.Boolean),
  /** Gantt: what happens to the records that wait for one that moves. Nothing without it. */
  push: Schema.optional(Schema.Literals(pushes)),
  /** Gantt: whether it opens with the critical path. */
  critical: Schema.optional(Schema.Boolean),
  /** Gantt: the saved plan that shows under the bars. */
  baseline: Schema.optional(baselineId),
  /** List: the link of the table to itself with the record that this one stands under. */
  parent: Schema.optional(fieldId),
  /** List: the links to the records under each one. The second starts in the table the first leads to. */
  below: Schema.optional(list(fieldId, 2)),
  /** Gallery: how large the cards are. */
  cards: Schema.optional(Schema.Literals(['small', 'medium', 'large'])),
  /** Chart: what is drawn from the records of the view. */
  chart: Schema.optional(viewChart),
  /** Map: the location that places a record. */
  place: Schema.optional(fieldId),
})
export type View = typeof view.Type
const filled = recordOf(fieldId, value)
/** Values that a new record starts with, and records that are made and linked along with it. */
export const template = Schema.Struct({
  id: templateId,
  name,
  order,
  values: filled,
  linked: list(Schema.Struct({ field: fieldId, values: filled }), 50),
})
export type Template = typeof template.Type
const lowest = Schema.Literals(roles)
/**
 * Who sees and changes what in a table. Each role is the lowest that may, and owners always may. What is not
 * named is for everybody who has the base. The server never sends what somebody may not see.
 */
export const access = Schema.Struct({
  see: Schema.optional(lowest),
  /**
   * People below this role only see records that name them in one of these person fields, or that they made.
   * With nothing in the list they see none.
   */
  records: Schema.optional(
    Schema.Struct({
      below: lowest,
      by: list(Schema.Union([Schema.Literal('maker'), fieldId]), 21),
    }),
  ),
  fields: Schema.optional(
    recordOf(fieldId, Schema.Struct({ see: Schema.optional(lowest), change: Schema.optional(lowest) })),
  ),
})
export type Access = typeof access.Type
/** What fills a table from elsewhere. Where that is exactly, and on whose behalf, only the server knows. */
export const source = Schema.Struct({
  kind: Schema.Literals(['view', 'csv']),
  /** What it is called: a base with its table and view, or a host. */
  name: text(1_000),
  /** Records that are gone there stay here. */
  keeps: Schema.optional(Schema.Boolean),
})
export type Source = typeof source.Type
const planned = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))
/** A plan as it was once: the first and last day of each record, from the two fields it was read from. */
export const baseline = Schema.Struct({
  id: baselineId,
  name,
  order,
  at: Schema.String,
  start: fieldId,
  end: Schema.optional(fieldId),
  days: recordOf(recordId, Schema.Tuple([planned, planned])),
})
export type Baseline = typeof baseline.Type
export const table = Schema.Struct({
  id: tableId,
  name,
  order,
  fields: recordOf(fieldId, field),
  records: recordOf(recordId, record),
  views: recordOf(viewId, view),
  templates: Schema.optional(recordOf(templateId, template)),
  access: Schema.optional(access),
  source: Schema.optional(source),
  baselines: Schema.optional(recordOf(baselineId, baseline)),
})
export type Table = typeof table.Type

export const fileKinds = ['any', 'pictures', 'pdf'] as const
/** How many files one question can take. */
export const mostAsked = 20
export const question = Schema.Struct({
  field: fieldId,
  label: Schema.optional(text(300)),
  help: Schema.optional(text(1_000)),
  required: Schema.Boolean,
  /** Asked only when the answers so far pass this: one rule, or several. */
  when: Schema.optional(Schema.Union([rule, filter])),
  /** Not shown. It takes only what the address of the form brings along. */
  hidden: Schema.optional(Schema.Boolean),
  /** The options of a choice that can be picked here. All of them without it. */
  options: Schema.optional(list(optionId, 500)),
  /** How a choice is shown. */
  look: Schema.optional(Schema.Literals(['list', 'buttons'])),
  /** The kinds of file people outside can send. A files field is asked only with this. */
  takes: Schema.optional(Schema.Literals(fileKinds)),
  /** The most files in one answer. */
  most: Schema.optional(whole(1, mostAsked)),
  /** Lets people outside search the names of the records a link offers. A link is asked only with this. */
  names: Schema.optional(Schema.Boolean),
})
export type Question = typeof question.Type
/** A heading between the questions of a form. The questions after it belong to it. */
export const section = Schema.Struct({
  heading: text(300),
  text: text(5_000),
  /** Starts a new page. */
  page: Schema.Boolean,
  /** Shown only when the answers so far pass this, with its questions, and with its whole page if it starts one. */
  when: Schema.optional(Schema.Union([rule, filter])),
})
export type Section = typeof section.Type
export const form = Schema.Struct({
  id: formId,
  name,
  order,
  table: tableId,
  intro: text(5_000),
  thanks: text(1_000),
  open: Schema.Boolean,
  questions: list(Schema.Union([question, section]), 200),
  cover: Schema.optional(color),
  /** Where people go after sending. */
  next: Schema.optional(urlOf(/^https$/).check(Schema.isMaxCodePoints(2_000))),
  /** Whether the page after sending offers to send another answer. It does without this. */
  again: Schema.optional(Schema.Boolean),
  /** How many answers it takes, ever. */
  limit: Schema.optional(whole(1, 1_000_000)),
  /** The moment from which it takes no more answers. */
  closes: Schema.optional(isoDateTime),
  /** Offers people to keep unfinished answers in their own browser. */
  keeps: Schema.optional(Schema.Boolean),
})
export type Form = typeof form.Type

/** Where a widget stands on a grid of 12 columns, and how many columns and rows it takes. */
export const place = Schema.Struct({ x: int, y: int, w: int, h: int })
export type Place = typeof place.Type
const everyWidget = { id: widgetId, title: text(200), wide: Schema.Boolean, place: Schema.optional(place) }
export const textWidget = Schema.Struct({
  ...everyWidget,
  kind: Schema.Literal('text'),
  text: text(20_000),
  /** The extension of the page that draws this. Where it is missing, the text shows. */
  extension: Schema.optional(text(100, 1)),
})
export type TextWidget = typeof textWidget.Type
/**
 * Only what belongs to the record that is chosen in a review of the same page: the record itself, or those
 * whose link leads to it. What a form or a button adds gets that link.
 */
const follows = Schema.optional(Schema.Struct({ widget: widgetId, link: Schema.optional(fieldId) }))
export const chartWidget = Schema.Struct({
  ...everyWidget,
  kind: Schema.Literals(chartKinds),
  table: tableId,
  filter: Schema.optional(filter),
  ...chartParts,
  /** List: the fields shown, and the order. */
  fields: Schema.optional(list(fieldId, 50)),
  sorts: Schema.optional(list(sort, 10)),
  follows,
})
export type ChartWidget = typeof chartWidget.Type
/** The top of a page: its title in large letters on a color. */
export const headerWidget = Schema.Struct({
  ...everyWidget,
  kind: Schema.Literal('header'),
  text: Schema.optional(text(2_000)),
  color: Schema.optional(color),
})
export type HeaderWidget = typeof headerWidget.Type
/** What a button does. A workflow runs for the record it follows, or once for the page. */
export const deed = byTag('kind', [
  Schema.Struct({ kind: Schema.Literal('run'), workflow: workflowId }),
  Schema.Struct({ kind: Schema.Literal('open'), address: urlOf(/^https?$/).check(Schema.isMaxCodePoints(2_000)) }),
  Schema.Struct({ kind: Schema.Literal('page'), page: dashboardId }),
  Schema.Struct({ kind: Schema.Literal('add'), table: tableId, values: filled }),
])
export type Deed = typeof deed.Type
/** Its title is what it says. */
export const buttonWidget = Schema.Struct({
  ...everyWidget,
  kind: Schema.Literal('button'),
  text: Schema.optional(text(2_000)),
  does: deed,
  follows,
})
export type ButtonWidget = typeof buttonWidget.Type
/** Records on the left, and the chosen one on the right with what can be done about it. */
export const reviewWidget = Schema.Struct({
  ...everyWidget,
  kind: Schema.Literal('review'),
  table: tableId,
  filter: Schema.optional(filter),
  sorts: Schema.optional(list(sort, 10)),
  fields: list(Schema.Struct({ field: fieldId, edits: Schema.Boolean }), 100),
  /** Each one sets some fields of the chosen record, such as Approve. */
  buttons: Schema.optional(
    list(Schema.Struct({ label: text(60, 1), color: Schema.optional(color), values: filled }), 10),
  ),
  comments: Schema.optional(Schema.Boolean),
  follows,
})
export type ReviewWidget = typeof reviewWidget.Type
/** Adds a record without leaving the page. */
export const formWidget = Schema.Struct({
  ...everyWidget,
  kind: Schema.Literal('form'),
  table: tableId,
  fields: list(Schema.Struct({ field: fieldId, label: Schema.optional(text(300)), required: Schema.Boolean }), 100),
  /** What every record gets besides the answers. */
  values: Schema.optional(filled),
  /** What the button says. */
  button: Schema.optional(text(60, 1)),
  follows,
})
export type FormWidget = typeof formWidget.Type
export const widget = byTag('kind', [textWidget, chartWidget, headerWidget, buttonWidget, reviewWidget, formWidget])
export type Widget = typeof widget.Type
export const isChart = (widget: Widget): widget is ChartWidget => 'measure' in widget
export const pageIcons = [
  'chart',
  'table',
  'form',
  'play',
  'people',
  'calendar',
  'star',
  'mail',
  'kanban',
  'gallery',
  'settings',
  'check',
  'warning',
  'robot',
  'file',
  'clock',
  'link',
  'comment',
  'bullets',
] as const
export const dashboard = Schema.Struct({
  id: dashboardId,
  name,
  order,
  widgets: list(widget, 50),
  /** For every widget of a table, on top of its own filter. */
  filters: Schema.optional(list(Schema.Struct({ table: tableId, filter }), 100)),
  icon: Schema.optional(Schema.Literals(pageIcons)),
  /** Pages of one group stand together under its name. */
  group: Schema.optional(trimmedText(60, 1)),
  /** The lowest role it is for. It keeps lists short and is no permission: the page is in the base all the same. */
  role: Schema.optional(Schema.Literals(roles)),
})
export type Dashboard = typeof dashboard.Type
/** The pages of the base as an app of their own, without tables and building tools. */
export const appLook = Schema.Struct({
  /** The name of the base without it. */
  name: Schema.optional(name),
  color: Schema.optional(color),
  /** Whether people below editor see the app when they open the base. */
  opens: Schema.optional(Schema.Boolean),
})
export type AppLook = typeof appLook.Type

/** An earlier step whose records are meant. Without it, the record that set the workflow off. */
const of = Schema.optional(stepId)
/**
 * What a workflow writes: a value, a copy of a field, a link to a record, or text with places to fill in.
 * Those are kept as {f_...}, {s_...} for the number of records of a step, {s_....f_...}, {record},
 * {hook.a.b}, {comment.text} and {s_....output.a.b} for what a script gave.
 */
export const written = Schema.Union([
  Schema.Struct({ value }),
  Schema.Struct({ from: fieldId, of }),
  Schema.Struct({ record: Schema.Literal(true), of }),
  Schema.Struct({ text: text(10_000) }),
])
export type Written = typeof written.Type
const writes = recordOf(fieldId, written)
/** The services a connection can be for. `apps.ts` says how each one is spoken to. */
export const appNames = ['slack', 'teams', 'discord', 'googleChat', 'jira', 'github', 'linear', 'notion'] as const
export type AppName = (typeof appNames)[number]
export const methods = ['POST', 'PUT', 'PATCH', 'GET', 'DELETE'] as const
const plainSteps = [
  Schema.Struct({ id: of, kind: Schema.Literal('set'), values: writes }),
  Schema.Struct({ id: of, kind: Schema.Literal('add'), table: tableId, values: writes }),
  Schema.Struct({
    id: of,
    kind: Schema.Literal('send'),
    url: urlOf(/^https?$/).check(Schema.isMaxCodePoints(2_000)),
    method: Schema.optional(Schema.Literals(methods)),
    headers: Schema.optional(Schema.Record(Schema.String, text(2_000))),
    body: Schema.optional(text(20_000)),
  }),
  Schema.Struct({
    id: stepId,
    kind: Schema.Literal('find'),
    table: tableId,
    filter: Schema.optional(filter),
    /** Fields that hold a value of the trigger or of an earlier step. */
    equals: Schema.optional(writes),
    sorts: list(sort, 10),
    limit: whole(1, 1_000),
  }),
  /** Changes the records of a step, or the ones they link to. */
  Schema.Struct({ id: of, kind: Schema.Literal('change'), of, link: Schema.optional(fieldId), values: writes }),
  Schema.Struct({ id: of, kind: Schema.Literal('delete'), of }),
  Schema.Struct({ id: of, kind: Schema.Literal('comment'), of, text: text(10_000, 1) }),
  Schema.Struct({
    id: of,
    kind: Schema.Literal('email'),
    /** Addresses with commas in between. A person field in it stands for the address of that person. */
    to: text(2_000),
    subject: text(300),
    text: text(20_000),
  }),
  /** Uses a connection to another service. The server keeps it under this name, with its key. */
  Schema.Struct({
    id: of,
    kind: Schema.Literal('app'),
    app: Schema.Literals(appNames),
    connection: text(100),
    fields: recordOf(text(60), text(20_000)),
  }),
  /** JavaScript that gets values as `input` and leaves something for later steps in `output`. */
  Schema.Struct({
    id: stepId,
    kind: Schema.Literal('script'),
    input: recordOf(text(60), text(10_000)),
    code: text(20_000),
  }),
] as const
export const plainStep = byTag('kind', plainSteps)
export type PlainStep = typeof plainStep.Type
interface Branching {
  readonly id?: string | undefined
  readonly kind: 'if'
  readonly of?: string | undefined
  readonly filter?: Filter | undefined
  /** Compares a text with places to fill in, such as {hook.type}. */
  readonly text?: string | undefined
  readonly is?: string | undefined
  readonly yes: readonly Step[]
  readonly no: readonly Step[]
}
/** Runs its steps for one record of an earlier step after another. */
interface Repeating {
  readonly id?: string | undefined
  readonly kind: 'repeat'
  readonly of: string
  readonly steps: readonly Step[]
}
export type Step = PlainStep | Branching | Repeating
const stepWith = (inside: Schema.Codec<Step>): Schema.Codec<Step> => {
  const branch = list(inside, 20)
  return byTag('kind', [
    ...plainSteps,
    Schema.Struct({
      id: of,
      kind: Schema.Literal('if'),
      of,
      filter: Schema.optional(filter),
      text: Schema.optional(text(2_000)),
      is: Schema.optional(text(2_000)),
      yes: branch,
      no: branch,
    }),
    Schema.Struct({ id: of, kind: Schema.Literal('repeat'), of: stepId, steps: branch }),
  ])
}
/** "if" and "repeat" go into each other this deep. */
export const stepLevels = 3
export const step = stepWith(stepWith(stepWith(plainStep)))

const clock = { at: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)), zone: text(60, 1) }
export const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
/** Edits take it as it is kept. What it does not know is left out there too, though edits refuse that elsewhere. */
const plannedAt = <const Parts extends Fields>(parts: Parts) => dropping(parts).annotate({ readOnly: true })
export const schedule = byTag('every', [
  plannedAt({ every: Schema.Literal('minutes'), minutes: whole(15, 1_440) }),
  plannedAt({ every: Schema.Literal('hour'), minute: whole(0, 59), zone: clock.zone }),
  plannedAt({ every: Schema.Literal('day'), ...clock }),
  plannedAt({
    every: Schema.Literal('week'),
    on: list(Schema.Literals(weekdays), 7, 1).annotate({ readOnly: true }),
    ...clock,
  }),
  /** A shorter month runs on its last day, so 31 is always the last one. */
  plannedAt({ every: Schema.Literal('month'), day: whole(1, 31), ...clock }),
  plannedAt({
    every: Schema.Literal('once'),
    date: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
    ...clock,
  }),
])
export type Schedule = typeof schedule.Type
/**
 * added: a record is new. matches: a record comes to pass the filter. changed: a record is changed.
 * submitted: somebody sent a form. commented: somebody commented on a record. pressed: somebody runs it by
 * hand on records. schedule and webhook come without a record.
 */
export const whens = [
  'added',
  'matches',
  'submitted',
  'changed',
  'commented',
  'schedule',
  'webhook',
  'pressed',
] as const
export const workflow = Schema.Struct({
  id: workflowId,
  name,
  order,
  on: Schema.Boolean,
  table: tableId,
  when: Schema.Literals(whens),
  filter: Schema.optional(filter),
  /** changed: only when one of these is. */
  fields: Schema.optional(list(fieldId, 200)),
  schedule: Schema.optional(schedule),
  steps: list(step, 20),
})
export type Workflow = typeof workflow.Type

/** A comment holds at most this many files. */
export const mostInComment = 10
export const reactions = ['yes', 'love', 'party', 'laugh', 'looking', 'done'] as const
export const reaction = Schema.Struct({ with: Schema.Literals(reactions), by: Schema.String, byName: Schema.String })
export type Reaction = typeof reaction.Type
export const comment = Schema.Struct({
  id: commentId,
  table: tableId,
  record: recordId,
  by: Schema.String,
  byName: Schema.String,
  at: Schema.String,
  /** A person who is mentioned is written as <@ID>, so the name shown is the one they have now. */
  text: trimmedText(10_000),
  /** Kept as in a files field. A comment that has some can go without text. */
  files: Schema.optional(list(Schema.String, mostInComment)),
  done: Schema.Boolean,
  /** The comment that started the thread. */
  replyTo: Schema.optional(commentId),
  edited: Schema.optional(Schema.String),
  reactions: Schema.optional(Schema.Record(Schema.String, reaction)),
})
export type Comment = typeof comment.Type

export const base = Schema.Struct({
  tables: recordOf(tableId, table),
  forms: recordOf(formId, form),
  dashboards: recordOf(dashboardId, dashboard),
  workflows: recordOf(workflowId, workflow),
  comments: recordOf(commentId, comment),
  /** Where the base has its day, such as Asia/Singapore. Without it, days are UTC. */
  zone: Schema.optional(text(60)),
  app: Schema.optional(appLook),
})
/** Somebody who can open the base, or could once. */
export interface KnownPerson {
  readonly id: string
  readonly name: string
  readonly gone?: boolean
}
/** People come from wherever the base lives. They are not saved with it. */
export type Base = typeof base.Type & { readonly people?: Readonly<Record<string, KnownPerson>> }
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
