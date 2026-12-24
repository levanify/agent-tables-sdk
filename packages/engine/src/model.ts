import { z } from 'zod'
import { roles } from './refusal.ts'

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
export const fileId = id('x')
export const stepId = id('s')
export const templateId = id('e')
export const baselineId = id('b')
export const name = z.string().trim().min(1).max(200)
const order = z.number()

export const colors = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export const color = z.enum(colors)
export type Color = z.output<typeof color>
export const option = z.object({ id: optionId, name, color }).readonly()
export type Option = z.output<typeof option>
export const hows = ['count', 'sum', 'average', 'min', 'max', 'list'] as const
export const how = z.enum(hows)
export type How = z.output<typeof how>
/** A rollup can take together more than a dashboard does. */
export const rollupHows = [...hows, 'median', 'range', 'unique', 'filled', 'all', 'any', 'joined'] as const
export const rollupHow = z.enum(rollupHows)
export type RollupHow = z.output<typeof rollupHow>
export const numberFormat = z.enum(['plain', 'percent', 'money'])
export const ratingIcons = ['star', 'heart', 'dot', 'flag'] as const
export const barcodes = ['qr', 'code128', 'code39', 'ean13', 'ean8', 'upca'] as const
export const dateLooks = ['iso', 'local', 'dmy', 'mdy'] as const

const about = {
  id: fieldId,
  name,
  order,
  description: z.string().max(2_000).optional(),
  /** Filled by the source of the table, so nobody here writes it. */
  synced: z.literal(true).optional(),
}
/** What a new record starts with. A date can also be "today+7", and people "me", who is whoever makes the record. */
const start = { default: z.lazy(() => value).optional() }
/** No two records may have the same. */
const sole = { unique: z.boolean().optional() }
/**
 * A language model writes the value from the fields that the prompt names as {f_...}: when somebody asks for
 * it, or also by itself when one of them changes.
 */
export const aiWhens = ['hand', 'changed'] as const
const aiSetting = z.object({ prompt: z.string().max(20_000), when: z.enum(aiWhens) }).readonly()
export type AiSetting = z.output<typeof aiSetting>
const helped = { ai: aiSetting.optional() }
/** Which linked records count. Without it, all of them. */
const counting = { filter: z.lazy(() => filter).optional() }
/** The fields whose changes count. Without it, all of them. */
const watching = { fields: z.array(fieldId).max(200).readonly().optional() }
export const mostPairs = 3
const simple = <const Kind extends string, Parts extends z.ZodRawShape = Record<never, never>>(
  kind: Kind,
  parts: Parts = {} as Parts,
) => z.object({ ...about, ...parts, kind: z.literal(kind) }).readonly()
export const field = z.discriminatedUnion('kind', [
  simple('text', { ...start, ...sole, ...helped }),
  /** Rich text is kept as Markdown. */
  simple('long', { ...start, ...helped, rich: z.boolean().optional() }),
  simple('email', { ...start, ...sole }),
  simple('url', { ...start, ...sole }),
  simple('phone', { ...start, ...sole }),
  simple('checkbox', { ...start, ...helped }),
  /** Out of 5 stars, unless it says otherwise. */
  simple('rating', { ...start, most: z.int().min(1).max(10).optional(), icon: z.enum(ratingIcons).optional() }),
  z
    .object({
      ...about,
      kind: z.literal('number'),
      format: numberFormat,
      decimals: z.int().min(0).max(8),
      symbol: z.string().max(5),
      /** Thousands are set apart, as in 1,200, unless this is false. */
      grouped: z.boolean().optional(),
      /** Shows a percentage as a bar. */
      bar: z.boolean().optional(),
      lowest: z.number().optional(),
      highest: z.number().optional(),
      ...start,
      ...sole,
      ...helped,
    })
    .readonly(),
  z
    .object({
      ...about,
      kind: z.literal('date'),
      time: z.boolean(),
      /** How people see it. It is kept, and agents read it, as 2026-01-31. */
      look: z.enum(dateLooks).optional(),
      /** Hours up to 12 with am and pm. */
      half: z.boolean().optional(),
      ...start,
      ...helped,
    })
    .readonly(),
  z
    .object({ ...about, kind: z.literal('choice'), options: z.array(option).max(500).readonly(), ...start, ...helped })
    .readonly(),
  z
    .object({ ...about, kind: z.literal('choices'), options: z.array(option).max(500).readonly(), ...start, ...helped })
    .readonly(),
  // A link shows in both tables. Only one of the two fields holds it, and the other is worked out from that.
  z
    .object({
      ...about,
      kind: z.literal('link'),
      table: tableId,
      mirror: fieldId,
      holds: z.boolean(),
      /** Takes one record. Records that linked to several before keep them until they are written again. */
      single: z.boolean().optional(),
      /** Which records the picker offers. It guides people and is not a check. */
      filter: z.lazy(() => filter).optional(),
    })
    .readonly(),
  z
    .object({ ...about, kind: z.literal('rollup'), link: fieldId, field: fieldId, how: rollupHow, ...counting })
    .readonly(),
  z.object({ ...about, kind: z.literal('lookup'), link: fieldId, field: fieldId, ...counting }).readonly(),
  // Fields inside a formula are written as {f_...}.
  z.object({ ...about, kind: z.literal('formula'), formula: z.string().max(2_000) }).readonly(),
  // Each file is one text in the list, as `packFile` in files.ts writes it.
  simple('files'),
  simple('counter', { prefix: z.string().max(20).optional(), digits: z.int().min(1).max(12).optional() }),
  simple('madeAt'),
  simple('madeBy'),
  /** The IDs of people, also when only one fits. */
  simple('person', { many: z.boolean(), ...start }),
  simple('changedAt', watching),
  simple('changedBy', watching),
  /** Seconds. */
  simple('duration', { seconds: z.boolean(), ...start }),
  simple('barcode', { code: z.enum(barcodes) }),
  // The address is a formula. A record gets a button only where it comes out as http or https.
  simple('button', { label: z.string().max(100), address: z.string().max(2_000) }),
  /** One text: an address, a point, or both as in "Office (1.3521, 103.8198)". places.ts reads it. */
  simple('location', start),
  /** A name that was typed, or lines that were drawn, as signatures.ts writes them. */
  simple('signature'),
  // Shows what records of another table have, found by equal values and not by a link.
  simple('match', {
    table: tableId,
    pairs: z
      .array(z.object({ here: fieldId, there: fieldId }).readonly())
      .min(1)
      .max(mostPairs)
      .readonly(),
    field: fieldId,
    /** How the values are taken together. Without it each shows by itself, as in a lookup. */
    how: rollupHow.optional(),
    ...counting,
  }),
])
export type Field = z.output<typeof field>
export type Kind = Field['kind']
export type FieldOf<K extends Kind> = Extract<Field, { readonly kind: K }>
export const kinds = field.options.map((one) => one.unwrap().shape.kind.value) as readonly Kind[]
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

export const value = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).readonly()])
export type Value = z.output<typeof value>
const stamp = z.object({ at: z.string(), by: z.string() }).readonly()
export const record = z
  .object({
    id: recordId,
    order,
    number: z.int(),
    at: z.string(),
    /** The ID of the person who made it, or the name of the agent, form or workflow. */
    by: z.string(),
    /** The ID of the person whose agent made it, where `by` has only the name of the agent. */
    maker: z.string().optional(),
    values: z.record(fieldId, value).readonly(),
    /** The last change of any value, and of each field that a "last changed" field watches. */
    changed: stamp.optional(),
    stamps: z.record(fieldId, stamp).readonly().optional(),
    /** A print of each value that AI wrote. Once the value is another one, somebody else wrote it. */
    ai: z.record(fieldId, z.string()).readonly().optional(),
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
  'noneOf',
  'allOf',
  'startsWith',
  'endsWith',
  'between',
  'hasPoint',
  'noPoint',
  'near',
] as const
export const rule = z
  .object({
    field: fieldId,
    test: z.enum(tests),
    value: value.optional(),
    /** The other end of "between", and the kilometres of "near". */
    to: value.optional(),
  })
  .readonly()
export type Rule = z.output<typeof rule>
/** Rules, and groups that have rules and an "all" or "any" of their own. */
export interface Filter {
  readonly match: 'all' | 'any'
  readonly rules: readonly Rule[]
  readonly groups?: readonly Filter[] | undefined
}
const filterParts = { match: z.enum(['all', 'any']), rules: z.array(rule).max(50).readonly() }
const withGroups = (group: z.ZodType<Filter>): z.ZodType<Filter> =>
  z.object({ ...filterParts, groups: z.array(group).max(20).readonly().optional() }).readonly()
// Three levels: the filter, its groups, and the groups in those.
export const filter = withGroups(withGroups(z.object(filterParts).readonly()))
export const sort = z.object({ field: fieldId, down: z.boolean() }).readonly()
export type Sort = z.output<typeof sort>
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
export const colorBy = z.union([
  z.object({ field: fieldId }).readonly(),
  z
    .object({
      conditions: z
        /** With a field, only that cell gets the color. Without one, the whole record. */
        .array(z.object({ filter, color, field: fieldId.optional() }).readonly())
        .max(20)
        .readonly(),
    })
    .readonly(),
])
export type ColorBy = z.output<typeof colorBy>
export const viewKinds = ['grid', 'kanban', 'calendar', 'timeline', 'gallery', 'gantt', 'list', 'chart', 'map'] as const
export const scales = ['day', 'week', 'month', 'quarter', 'year', 'list'] as const
export type Scale = (typeof scales)[number]
/** What happens to the records that wait for one that moves: nothing, only what is needed, or the gap stays. */
export const pushes = ['never', 'overlap', 'keep'] as const
export type Push = (typeof pushes)[number]
export const view = z
  .object({
    id: viewId,
    name,
    order,
    kind: z.enum(viewKinds),
    filter: filter.optional(),
    sorts: z.array(sort).max(10).readonly(),
    hidden: z.array(fieldId).readonly(),
    /** Kanban: the choice of each lane. Grids saved before `groups` have their one group here. */
    group: fieldId.optional(),
    /** Calendar and timeline: the dates that place a record. */
    start: fieldId.optional(),
    end: fieldId.optional(),
    /** Gallery and kanban: the files whose first picture is on the card. */
    cover: fieldId.optional(),
    widths: z.record(fieldId, z.number()).readonly(),
    /** Grid: groups in groups, the outermost first. */
    groups: z.array(sort).max(3).readonly().optional(),
    hideEmptyGroups: z.boolean().optional(),
    rowHeight: z.enum(rowHeights).optional(),
    colorBy: colorBy.optional(),
    summaries: z.record(fieldId, z.enum(summaryKinds)).readonly().optional(),
    /** How many of the first columns stay while the rest scrolls. One, if it is not said. */
    frozen: z.int().min(0).max(200).optional(),
    /** Fields in the order of this view. Those that are missing follow in the order of the table. */
    fieldOrder: z.array(fieldId).readonly().optional(),
    /** Whose personal view it is. Nobody else gets it. */
    owner: z.string().max(100).optional(),
    /** Nobody changes the view until it is unlocked. */
    locked: z.boolean().optional(),
    /** Calendar, timeline and gantt: how much time it shows when it opens. */
    scale: z.enum(scales).optional(),
    /** Kanban: the number that is added up for each lane. */
    total: fieldId.optional(),
    /** Gantt: the link of the table to itself with the records that have to end before this one starts. */
    after: fieldId.optional(),
    /** Gantt: the number that says how much is done. */
    progress: fieldId.optional(),
    /** Gantt: moving a record skips Saturdays and Sundays. */
    workdays: z.boolean().optional(),
    /** Gantt: what happens to the records that wait for one that moves. Nothing without it. */
    push: z.enum(pushes).optional(),
    /** Gantt: whether it opens with the critical path. */
    critical: z.boolean().optional(),
    /** Gantt: the saved plan that shows under the bars. */
    baseline: baselineId.optional(),
    /** List: the link of the table to itself with the record that this one stands under. */
    parent: fieldId.optional(),
    /** List: the links to the records under each one. The second starts in the table the first leads to. */
    below: z.array(fieldId).max(2).readonly().optional(),
    /** Gallery: how large the cards are. */
    cards: z.enum(['small', 'medium', 'large']).optional(),
    /** Chart: what is drawn from the records of the view. */
    chart: z.lazy(() => viewChart).optional(),
    /** Map: the location that places a record. */
    place: fieldId.optional(),
  })
  .readonly()
export type View = z.output<typeof view>
const filled = z.record(fieldId, value).readonly()
/** Values that a new record starts with, and records that are made and linked along with it. */
export const template = z
  .object({
    id: templateId,
    name,
    order,
    values: filled,
    linked: z
      .array(z.object({ field: fieldId, values: filled }).readonly())
      .max(50)
      .readonly(),
  })
  .readonly()
export type Template = z.output<typeof template>
const lowest = z.enum(roles)
/**
 * Who sees and changes what in a table. Each role is the lowest that may, and owners always may. What is not
 * named is for everybody who has the base. The server never sends what somebody may not see.
 */
export const access = z
  .object({
    see: lowest.optional(),
    /**
     * People below this role only see records that name them in one of these person fields, or that they made.
     * With nothing in the list they see none.
     */
    records: z
      .object({
        below: lowest,
        by: z
          .array(z.union([z.literal('maker'), fieldId]))
          .max(21)
          .readonly(),
      })
      .readonly()
      .optional(),
    fields: z
      .record(fieldId, z.object({ see: lowest.optional(), change: lowest.optional() }).readonly())
      .readonly()
      .optional(),
  })
  .readonly()
export type Access = z.output<typeof access>
/** What fills a table from elsewhere. Where that is exactly, and on whose behalf, only the server knows. */
export const source = z
  .object({
    kind: z.enum(['view', 'csv']),
    /** What it is called: a base with its table and view, or a host. */
    name: z.string().max(1_000),
    /** Records that are gone there stay here. */
    keeps: z.boolean().optional(),
  })
  .readonly()
export type Source = z.output<typeof source>
const planned = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
/** A plan as it was once: the first and last day of each record, from the two fields it was read from. */
export const baseline = z
  .object({
    id: baselineId,
    name,
    order,
    at: z.string(),
    start: fieldId,
    end: fieldId.optional(),
    days: z.record(recordId, z.tuple([planned, planned]).readonly()).readonly(),
  })
  .readonly()
export type Baseline = z.output<typeof baseline>
export const table = z
  .object({
    id: tableId,
    name,
    order,
    fields: z.record(fieldId, field).readonly(),
    records: z.record(recordId, record).readonly(),
    views: z.record(viewId, view).readonly(),
    templates: z.record(templateId, template).readonly().optional(),
    access: access.optional(),
    source: source.optional(),
    baselines: z.record(baselineId, baseline).readonly().optional(),
  })
  .readonly()
export type Table = z.output<typeof table>

export const fileKinds = ['any', 'pictures', 'pdf'] as const
/** How many files one question can take. */
export const mostAsked = 20
export const question = z
  .object({
    field: fieldId,
    label: z.string().max(300).optional(),
    help: z.string().max(1_000).optional(),
    required: z.boolean(),
    /** Asked only when the answers so far pass this: one rule, or several. */
    when: z.union([rule, filter]).optional(),
    /** Not shown. It takes only what the address of the form brings along. */
    hidden: z.boolean().optional(),
    /** The options of a choice that can be picked here. All of them without it. */
    options: z.array(optionId).max(500).readonly().optional(),
    /** How a choice is shown. */
    look: z.enum(['list', 'buttons']).optional(),
    /** The kinds of file people outside can send. A files field is asked only with this. */
    takes: z.enum(fileKinds).optional(),
    /** The most files in one answer. */
    most: z.int().min(1).max(mostAsked).optional(),
    /** Lets people outside search the names of the records a link offers. A link is asked only with this. */
    names: z.boolean().optional(),
  })
  .readonly()
export type Question = z.output<typeof question>
/** A heading between the questions of a form. The questions after it belong to it. */
export const section = z
  .object({
    heading: z.string().max(300),
    text: z.string().max(5_000),
    /** Starts a new page. */
    page: z.boolean(),
    /** Shown only when the answers so far pass this, with its questions, and with its whole page if it starts one. */
    when: z.union([rule, filter]).optional(),
  })
  .readonly()
export type Section = z.output<typeof section>
export const form = z
  .object({
    id: formId,
    name,
    order,
    table: tableId,
    intro: z.string().max(5_000),
    thanks: z.string().max(1_000),
    open: z.boolean(),
    questions: z
      .array(z.union([question, section]))
      .max(200)
      .readonly(),
    cover: color.optional(),
    /** Where people go after sending. */
    next: z
      .url({ protocol: /^https$/ })
      .max(2_000)
      .optional(),
    /** Whether the page after sending offers to send another answer. It does without this. */
    again: z.boolean().optional(),
    /** How many answers it takes, ever. */
    limit: z.int().min(1).max(1_000_000).optional(),
    /** The moment from which it takes no more answers. */
    closes: z.iso.datetime().optional(),
    /** Offers people to keep unfinished answers in their own browser. */
    keeps: z.boolean().optional(),
  })
  .readonly()
export type Form = z.output<typeof form>

export const measure = z.object({ how: how.exclude(['list']), field: fieldId.optional() }).readonly()
export type Measure = z.output<typeof measure>
/** Where a widget stands on a grid of 12 columns, and how many columns and rows it takes. */
export const place = z.object({ x: z.int(), y: z.int(), w: z.int(), h: z.int() }).readonly()
export type Place = z.output<typeof place>
export const periods = ['day', 'week', 'month', 'quarter', 'year'] as const
export const period = z.enum(periods)
export type Period = z.output<typeof period>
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
export const sortedBy = z.enum(['given', 'largest', 'smallest'])
const everyWidget = { id: widgetId, title: z.string().max(200), wide: z.boolean(), place: place.optional() }
export const textWidget = z
  .object({
    ...everyWidget,
    kind: z.literal('text'),
    text: z.string().max(20_000),
    /** The extension of the page that draws this. Where it is missing, the text shows. */
    extension: z.string().min(1).max(100).optional(),
  })
  .readonly()
export type TextWidget = z.output<typeof textWidget>
const chartParts = {
  by: fieldId.optional(),
  /** A second field that splits each bar, line or row again. */
  split: fieldId.optional(),
  /** Bars and columns: the parts of one bar on top of each other instead of side by side. */
  stacked: z.boolean().optional(),
  /** Takes the dates of one period together. */
  every: period.optional(),
  sort: sortedBy.optional(),
  /** Shows only the first ones. */
  top: z.int().min(1).max(200).optional(),
  measure,
  /** Combined: what the line shows, over the columns of the measure. */
  line: measure.optional(),
  /** Scatter: the fields that place a record. */
  x: fieldId.optional(),
  y: fieldId.optional(),
  target: z.number().optional(),
  /** Number: counts only this period of a date field, and says how the one before it was. */
  compare: z.object({ field: fieldId, every: period }).readonly().optional(),
}
/** A chart of the records of a view. A list of them is a view of its own. */
export const viewChart = z.object({ kind: z.enum(chartKinds).exclude(['list']), ...chartParts }).readonly()
export type ViewChart = z.output<typeof viewChart>
/**
 * Only what belongs to the record that is chosen in a review of the same page: the record itself, or those
 * whose link leads to it. What a form or a button adds gets that link.
 */
const follows = z.object({ widget: widgetId, link: fieldId.optional() }).readonly().optional()
export const chartWidget = z
  .object({
    ...everyWidget,
    kind: z.enum(chartKinds),
    table: tableId,
    filter: filter.optional(),
    ...chartParts,
    /** List: the fields shown, and the order. */
    fields: z.array(fieldId).max(50).readonly().optional(),
    sorts: z.array(sort).max(10).readonly().optional(),
    follows,
  })
  .readonly()
export type ChartWidget = z.output<typeof chartWidget>
/** The top of a page: its title in large letters on a color. */
export const headerWidget = z
  .object({
    ...everyWidget,
    kind: z.literal('header'),
    text: z.string().max(2_000).optional(),
    color: color.optional(),
  })
  .readonly()
export type HeaderWidget = z.output<typeof headerWidget>
/** What a button does. A workflow runs for the record it follows, or once for the page. */
export const deed = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('run'), workflow: workflowId }).readonly(),
  z.object({ kind: z.literal('open'), address: z.url({ protocol: /^https?$/ }).max(2_000) }).readonly(),
  z.object({ kind: z.literal('page'), page: dashboardId }).readonly(),
  z.object({ kind: z.literal('add'), table: tableId, values: filled }).readonly(),
])
export type Deed = z.output<typeof deed>
/** Its title is what it says. */
export const buttonWidget = z
  .object({ ...everyWidget, kind: z.literal('button'), text: z.string().max(2_000).optional(), does: deed, follows })
  .readonly()
export type ButtonWidget = z.output<typeof buttonWidget>
/** Records on the left, and the chosen one on the right with what can be done about it. */
export const reviewWidget = z
  .object({
    ...everyWidget,
    kind: z.literal('review'),
    table: tableId,
    filter: filter.optional(),
    sorts: z.array(sort).max(10).readonly().optional(),
    fields: z
      .array(z.object({ field: fieldId, edits: z.boolean() }).readonly())
      .max(100)
      .readonly(),
    /** Each one sets some fields of the chosen record, such as Approve. */
    buttons: z
      .array(z.object({ label: z.string().min(1).max(60), color: color.optional(), values: filled }).readonly())
      .max(10)
      .readonly()
      .optional(),
    comments: z.boolean().optional(),
    follows,
  })
  .readonly()
export type ReviewWidget = z.output<typeof reviewWidget>
/** Adds a record without leaving the page. */
export const formWidget = z
  .object({
    ...everyWidget,
    kind: z.literal('form'),
    table: tableId,
    fields: z
      .array(z.object({ field: fieldId, label: z.string().max(300).optional(), required: z.boolean() }).readonly())
      .max(100)
      .readonly(),
    /** What every record gets besides the answers. */
    values: filled.optional(),
    /** What the button says. */
    button: z.string().min(1).max(60).optional(),
    follows,
  })
  .readonly()
export type FormWidget = z.output<typeof formWidget>
export const widget = z.discriminatedUnion('kind', [
  textWidget,
  chartWidget,
  headerWidget,
  buttonWidget,
  reviewWidget,
  formWidget,
])
export type Widget = z.output<typeof widget>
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
export const dashboard = z
  .object({
    id: dashboardId,
    name,
    order,
    widgets: z.array(widget).max(50).readonly(),
    /** For every widget of a table, on top of its own filter. */
    filters: z
      .array(z.object({ table: tableId, filter }).readonly())
      .max(100)
      .readonly()
      .optional(),
    icon: z.enum(pageIcons).optional(),
    /** Pages of one group stand together under its name. */
    group: z.string().trim().min(1).max(60).optional(),
    /** The lowest role it is for. It keeps lists short and is no permission: the page is in the base all the same. */
    role: z.enum(roles).optional(),
  })
  .readonly()
export type Dashboard = z.output<typeof dashboard>
/** The pages of the base as an app of their own, without tables and building tools. */
export const appLook = z
  .object({
    /** The name of the base without it. */
    name: name.optional(),
    color: color.optional(),
    /** Whether people below editor see the app when they open the base. */
    opens: z.boolean().optional(),
  })
  .readonly()
export type AppLook = z.output<typeof appLook>

/** An earlier step whose records are meant. Without it, the record that set the workflow off. */
const of = stepId.optional()
/**
 * What a workflow writes: a value, a copy of a field, a link to a record, or text with places to fill in.
 * Those are kept as {f_...}, {s_...} for the number of records of a step, {s_....f_...}, {record},
 * {hook.a.b}, {comment.text} and {s_....output.a.b} for what a script gave.
 */
export const written = z.union([
  z.object({ value }).readonly(),
  z.object({ from: fieldId, of }).readonly(),
  z.object({ record: z.literal(true), of }).readonly(),
  z.object({ text: z.string().max(10_000) }).readonly(),
])
export type Written = z.output<typeof written>
const writes = z.record(fieldId, written).readonly()
/** The services a connection can be for. `apps.ts` says how each one is spoken to. */
export const appNames = ['slack', 'teams', 'discord', 'googleChat', 'jira', 'github', 'linear', 'notion'] as const
export type AppName = (typeof appNames)[number]
export const methods = ['POST', 'PUT', 'PATCH', 'GET', 'DELETE'] as const
const plainSteps = [
  z.object({ id: of, kind: z.literal('set'), values: writes }).readonly(),
  z.object({ id: of, kind: z.literal('add'), table: tableId, values: writes }).readonly(),
  z
    .object({
      id: of,
      kind: z.literal('send'),
      url: z.url({ protocol: /^https?$/ }).max(2_000),
      method: z.enum(methods).optional(),
      headers: z.record(z.string(), z.string().max(2_000)).readonly().optional(),
      body: z.string().max(20_000).optional(),
    })
    .readonly(),
  z
    .object({
      id: stepId,
      kind: z.literal('find'),
      table: tableId,
      filter: filter.optional(),
      /** Fields that hold a value of the trigger or of an earlier step. */
      equals: writes.optional(),
      sorts: z.array(sort).max(10).readonly(),
      limit: z.int().min(1).max(1_000),
    })
    .readonly(),
  /** Changes the records of a step, or the ones they link to. */
  z.object({ id: of, kind: z.literal('change'), of, link: fieldId.optional(), values: writes }).readonly(),
  z.object({ id: of, kind: z.literal('delete'), of }).readonly(),
  z.object({ id: of, kind: z.literal('comment'), of, text: z.string().min(1).max(10_000) }).readonly(),
  z
    .object({
      id: of,
      kind: z.literal('email'),
      /** Addresses with commas in between. A person field in it stands for the address of that person. */
      to: z.string().max(2_000),
      subject: z.string().max(300),
      text: z.string().max(20_000),
    })
    .readonly(),
  /** Uses a connection to another service. The server keeps it under this name, with its key. */
  z
    .object({
      id: of,
      kind: z.literal('app'),
      app: z.enum(appNames),
      connection: z.string().max(100),
      fields: z.record(z.string().max(60), z.string().max(20_000)).readonly(),
    })
    .readonly(),
  /** JavaScript that gets values as `input` and leaves something for later steps in `output`. */
  z
    .object({
      id: stepId,
      kind: z.literal('script'),
      input: z.record(z.string().max(60), z.string().max(10_000)).readonly(),
      code: z.string().max(20_000),
    })
    .readonly(),
] as const
export const plainStep = z.discriminatedUnion('kind', plainSteps)
export type PlainStep = z.output<typeof plainStep>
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
const stepWith = (inside: z.ZodType<Step>): z.ZodType<Step> => {
  const branch = z.array(inside).max(20).readonly()
  return z.discriminatedUnion('kind', [
    ...plainSteps,
    z
      .object({
        id: of,
        kind: z.literal('if'),
        of,
        filter: filter.optional(),
        text: z.string().max(2_000).optional(),
        is: z.string().max(2_000).optional(),
        yes: branch,
        no: branch,
      })
      .readonly(),
    z.object({ id: of, kind: z.literal('repeat'), of: stepId, steps: branch }).readonly(),
  ])
}
/** "if" and "repeat" go into each other this deep. */
export const stepLevels = 3
export const step = stepWith(stepWith(stepWith(plainStep)))

const clock = { at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), zone: z.string().min(1).max(60) }
export const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export const schedule = z.discriminatedUnion('every', [
  z.object({ every: z.literal('minutes'), minutes: z.int().min(15).max(1_440) }).readonly(),
  z.object({ every: z.literal('hour'), minute: z.int().min(0).max(59), zone: clock.zone }).readonly(),
  z.object({ every: z.literal('day'), ...clock }).readonly(),
  z.object({ every: z.literal('week'), on: z.array(z.enum(weekdays)).min(1).max(7).readonly(), ...clock }).readonly(),
  /** A shorter month runs on its last day, so 31 is always the last one. */
  z.object({ every: z.literal('month'), day: z.int().min(1).max(31), ...clock }).readonly(),
  z.object({ every: z.literal('once'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ...clock }).readonly(),
])
export type Schedule = z.output<typeof schedule>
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
export const workflow = z
  .object({
    id: workflowId,
    name,
    order,
    on: z.boolean(),
    table: tableId,
    when: z.enum(whens),
    filter: filter.optional(),
    /** changed: only when one of these is. */
    fields: z.array(fieldId).max(200).readonly().optional(),
    schedule: schedule.optional(),
    steps: z.array(step).max(20).readonly(),
  })
  .readonly()
export type Workflow = z.output<typeof workflow>

/** A comment holds at most this many files. */
export const mostInComment = 10
export const reactions = ['yes', 'love', 'party', 'laugh', 'looking', 'done'] as const
export const reaction = z.object({ with: z.enum(reactions), by: z.string(), byName: z.string() }).readonly()
export type Reaction = z.output<typeof reaction>
export const comment = z
  .object({
    id: commentId,
    table: tableId,
    record: recordId,
    by: z.string(),
    byName: z.string(),
    at: z.string(),
    /** A person who is mentioned is written as <@u_...>, so the name shown is the one they have now. */
    text: z.string().trim().max(10_000),
    /** Kept as in a files field. A comment that has some can go without text. */
    files: z.array(z.string()).max(mostInComment).readonly().optional(),
    done: z.boolean(),
    /** The comment that started the thread. */
    replyTo: commentId.optional(),
    edited: z.string().optional(),
    reactions: z.record(z.string(), reaction).readonly().optional(),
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
    /** Where the base has its day, such as Asia/Singapore. Without it, days are UTC. */
    zone: z.string().max(60).optional(),
    app: appLook.optional(),
  })
  .readonly()
/** Somebody who can open the base, or could once. */
export interface KnownPerson {
  readonly id: string
  readonly name: string
  readonly gone?: boolean
}
/** People come from wherever the base lives. They are not saved with it. */
export type Base = z.output<typeof base> & { readonly people?: Readonly<Record<string, KnownPerson>> }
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
