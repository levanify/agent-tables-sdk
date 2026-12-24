import { z } from 'zod'
import { isList } from '../cells.ts'
import { readWhen } from '../days.ts'
import { asFilter, keepRules, rulesIn } from '../filters.ts'
import { hasOptions, isAsked, isSection } from '../forms.ts'
import {
  type Base,
  canAsk,
  chartKinds,
  color,
  type Dashboard,
  dashboardId,
  type Field,
  type Filter,
  type Form,
  fieldsOf,
  fileKinds,
  formId,
  inOrder,
  isWorkedOut,
  mostAsked,
  name,
  pageIcons,
  type Question,
  type Rule,
  rowHeights,
  summaryKinds,
  type Table,
  tests,
  type Value,
  type View,
  value,
  viewId,
  viewKinds,
  type Widget,
  type Workflow,
  widgetId,
} from '../model.ts'
import { placeIn, pointOf } from '../places.ts'
import { isRefusal, type Refusal, refuse, roles } from '../refusal.ts'
import { summariesFor, summaryIn } from '../summaries.ts'
import { type Json, same } from '../tree.ts'
import { dateIn, find, ruleField, valueIn } from '../values.ts'
import { canBeLane, viewGuess } from '../view-fields.ts'
import { colorByOf, groupsOf, type ViewSettings } from '../views.ts'
import { chartIn, chartParts, chartSays, partsOfChart, strangePart } from './chart-parts.ts'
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
import { extrasIn, extrasParts, keptExtras } from './view-extras.ts'

export { each }

const ruleInput = z.strictObject({
  field: fieldKey,
  test: z
    .enum(tests)
    .describe(
      'anyOf, noneOf and allOf take a list. between takes value and to, and both ends count. A date can be in a period: is "this week", between "last month" and "today". hasPoint, noPoint and near are for locations. near takes a point as value, such as "1.3521, 103.8198", and kilometres as to',
    ),
  value: value
    .optional()
    .describe(
      'Dates can be 2026-01-31, "today", "tomorrow", "yesterday", "today+7", "today-30", "this week", "last month", "next year", "past 7 days" or "next 7 days". Weeks start on Monday, days are those of the time zone of the base, and past and next days count today',
    ),
  to: value.optional().describe('between: the other end. near: how many kilometres'),
})
type RuleInput = z.output<typeof ruleInput>
interface FilterInput {
  readonly match: 'all' | 'any'
  readonly rules: readonly RuleInput[]
  readonly groups?: readonly FilterInput[] | undefined
}
const filterParts = { match: z.enum(['all', 'any']).default('all'), rules: z.array(ruleInput).max(50).default([]) }
const withGroups = (group: z.ZodType<FilterInput>): z.ZodType<FilterInput> =>
  z.strictObject({
    ...filterParts,
    groups: z
      .array(group)
      .max(20)
      .optional()
      .describe('Groups of rules, each with its own all or any. A group can have groups, up to three levels in all'),
  })
export const filterInput = withGroups(withGroups(z.strictObject(filterParts)))
const mostRules = 100
export const sortInput = z.strictObject({ field: fieldKey, down: z.boolean().default(false) })

/** What rules said before. Options and records that are gone by now may stay in them. Rules about a gone field leave. */
export type Held = ReadonlySet<unknown>
export const heldBy = (...filters: readonly (Filter | undefined)[]): Held =>
  new Set(filters.flatMap(rulesIn).flatMap(({ field, value, to }) => [field, value, to].flat()))
const isListTest = (test: Rule['test']) => test === 'anyOf' || test === 'noneOf' || test === 'allOf'
/** One end of a rule as it is kept. Null is blank. */
function endIn(base: Base, field: Field, test: Rule['test'], given: Value, held: Held): Value | null | Refusal {
  if (isWorkedOut(field)) return given
  if (field.kind === 'checkbox' && given === false) return false
  // A day stays a day where the field has a time, so that it covers all its hours.
  if (field.kind === 'date' && typeof given === 'string') {
    const text = given.trim()
    if (readWhen(text) !== undefined || dateIn(text, false) === text) return text
  }
  const read = (one: Value) => {
    const found = valueIn(base, field, one as string)
    return isRefusal(found) && held.has(one) ? one : found
  }
  if (field.kind !== 'choice' && !isList(field)) return read(given)
  const ids = each(Array.isArray(given) ? (given as readonly string[]) : [given], read)
  if (isRefusal(ids)) return ids
  const list = [...new Set(ids.flatMap((one) => (one === null ? [] : one)) as string[])]
  if (list.length === 0) return null
  return field.kind === 'choice' && !isListTest(test) && !Array.isArray(given) ? (list[0] ?? null) : list
}
function ruleIn(base: Base, table: Table, { field: key, test, value, to }: RuleInput, held: Held): Rule | Refusal {
  const found = find('field', table.fields, key)
  if (isRefusal(found)) return found
  const field = ruleField(base, table, found)
  const about = { field: field.id, test }
  if (test === 'empty' || test === 'filled') return about
  if (test === 'hasPoint' || test === 'noPoint' || test === 'near') {
    // A field can have become another kind since the rule was made.
    if (field.kind !== 'location' && !held.has(field.id)) return refuse('invalid', `${field.name} is not a location`)
    return test === 'near' ? nearIn(about, value, to) : about
  }
  if (value === undefined) return about
  if (test === 'contains' || test === 'containsNot' || test === 'startsWith' || test === 'endsWith')
    return { ...about, value: String(value) }
  const from = endIn(base, field, test, value, held),
    till = test !== 'between' || to === undefined ? null : endIn(base, field, test, to, held)
  if (isRefusal(from)) return from
  if (isRefusal(till)) return till
  return { ...about, ...(from === null ? {} : { value: from }), ...(till === null ? {} : { to: till }) }
}
function nearIn(about: Pick<Rule, 'field' | 'test'>, value: Value | undefined, to: Value | undefined): Rule | Refusal {
  const middle = value === undefined || value === '' ? undefined : (placeIn(value as string) ?? ''),
    far = to === undefined || to === '' ? undefined : Number(to)
  if (middle !== undefined && pointOf(middle) === undefined)
    return refuse(
      'invalid',
      `near needs a point such as "1.3521, 103.8198", not ${JSON.stringify(value).slice(0, 100)}`,
    )
  if (far !== undefined && !(far > 0)) return refuse('invalid', 'near needs a number of kilometres above 0 as "to"')
  return { ...about, ...(middle === undefined ? {} : { value: middle }), ...(far === undefined ? {} : { to: far }) }
}
export function filterIn(
  base: Base,
  table: Table,
  input: FilterInput | Filter,
  held: Held = new Set(),
): Filter | Refusal {
  if (rulesIn(input).length > mostRules) return refuse('too_large', `A filter has at most ${mostRules} rules`)
  const isLeft = ({ field }: RuleInput) => table.fields[field] === undefined && held.has(field)
  const rules = each(
      input.rules.filter((one) => !isLeft(one)),
      (one) => ruleIn(base, table, one, held),
    ),
    groups = each(input.groups ?? [], (one) => filterIn(base, table, one, held))
  if (isRefusal(rules)) return rules
  if (isRefusal(groups)) return groups
  const filled = groups.filter((group) => rulesIn(group).length > 0)
  return { match: input.match, rules, ...(filled.length === 0 ? {} : { groups: filled }) }
}
export const idOf = (table: Table) => (key: string) => {
  const field = find('field', table.fields, key)
  return isRefusal(field) ? field : field.id
}
export const sortsIn = (table: Table, sorts: readonly z.output<typeof sortInput>[]) =>
  each(sorts, ({ field, down }) => {
    const id = idOf(table)(field)
    return isRefusal(id) ? id : { field: id, down }
  })

const viewParts = {
  filter: filterInput.nullable().optional(),
  sorts: z.array(sortInput).max(10).optional(),
  hidden: z.array(fieldKey).optional().describe('Fields that are not shown'),
  group: fieldKey
    .nullable()
    .optional()
    .describe(
      'kanban: the choice, person or link field that makes the lanes. timeline: makes groups. grid: short for groups with this one field',
    ),
  start: fieldKey.nullable().optional().describe('calendar, timeline and gantt: the date field'),
  end: fieldKey
    .nullable()
    .optional()
    .describe('calendar, timeline and gantt: the date field where it ends. In a gantt, no end is a milestone'),
  cover: fieldKey.nullable().optional().describe('gallery and kanban: the files field whose first picture is shown'),
  widths: z.record(z.string(), z.number().min(60).max(1_000)).optional(),
  groups: z.array(sortInput).max(3).optional().describe('grid: groups in groups, the outermost first'),
  hideEmptyGroups: z.boolean().optional().describe('grid: leave out options that no record has'),
  rowHeight: z.enum(rowHeights).optional().describe('grid: higher rows show more lines of a text. Short without it'),
  colorBy: z
    .union([
      z.strictObject({ field: fieldKey }),
      z.strictObject({
        conditions: z
          .array(z.strictObject({ filter: filterInput, color, field: fieldKey.optional() }))
          .min(1)
          .max(20),
      }),
    ])
    .nullable()
    .optional()
    .describe(
      'Colors records by {"field": a choice field}, or by {"conditions": [{"filter", "color"}]} where the first that passes counts. A condition with a field colors only that cell. Null takes the colors away',
    ),
  summaries: z
    .record(z.string(), z.enum(summaryKinds).nullable())
    .optional()
    .describe('grid: fields, each with what stands under its column. Null takes it away, and the rest stay'),
  frozen: z
    .int()
    .min(0)
    .max(200)
    .optional()
    .describe('grid: how many of the first columns stay while the rest scrolls. One without it'),
  fieldOrder: z
    .array(fieldKey)
    .optional()
    .describe('Fields in the order of this view, after the first field of the table. Missing ones follow'),
  locked: z.boolean().optional().describe('A locked view takes no change until one with "locked": false'),
  personal: z
    .boolean()
    .optional()
    .describe(
      'Only you see it in your list, and only you change it. It is no secret: anyone who has the base can read it',
    ),
  ...extrasParts,
}
type ViewParts = { readonly [Part in keyof typeof viewParts]?: z.output<(typeof viewParts)[Part]> }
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

/** One of two shapes. What is wrong is said for the shape that was meant. */
const either = <One extends z.ZodType, Other extends z.ZodType>(one: One, other: Other, ...marks: readonly string[]) =>
  z.union([one, other], {
    error: ({ input, errors }) =>
      errors[typeof input === 'object' && input !== null && marks.some((mark) => mark in input) ? 1 : 0]
        ?.map(({ path, message }) => (path.length === 0 ? message : `${message} at ${path.join('.')}`))
        .join('. '),
  })
const whenInput = either(
  ruleInput,
  filterInput.refine((filter) => rulesIn(filter).length > 0, { error: 'Needs a rule', abort: true }),
  'rules',
  'groups',
).optional()
const questionInput = z.strictObject({
  field: fieldKey,
  label: z.string().max(300).optional(),
  help: z.string().max(1_000).optional(),
  required: z.boolean().default(false),
  when: whenInput.describe('Ask only when earlier answers pass this: one rule, or {"match": "all", "rules": [...]}'),
  hidden: z
    .boolean()
    .optional()
    .describe('Never shown. Filled only from the address: ?prefill_Source=ad, by the name or ID of the field'),
  options: z.array(key).max(500).optional().describe('choice and choices: the only options to offer. All without it'),
  look: z.enum(['list', 'buttons']).optional().describe('choice and choices: how the options are shown'),
  takes: z.enum(fileKinds).optional().describe('files: what people outside can send. Any kind without it'),
  most: z.int().min(1).max(mostAsked).optional().describe(`files: how many in one answer. ${mostAsked} without it`),
  names: z
    .boolean()
    .optional()
    .describe(
      'link: true lets anyone with the link to the form search the names of the records that the field offers. A link is asked only with it',
    ),
})
const sectionInput = z.strictObject({
  heading: z.string().max(300),
  text: z.string().max(5_000).default(''),
  page: z.boolean().default(false).describe('Starts a new page'),
  when: whenInput.describe(
    'Show it and its questions only when earlier answers pass this. With "page", the whole page',
  ),
})
const formParts = {
  name: name.optional(),
  intro: z.string().max(5_000).optional(),
  thanks: z.string().max(1_000).optional(),
  open: z.boolean().optional().describe('Whether anyone with the link can send it'),
  questions: z
    .array(either(questionInput, sectionInput, 'heading'))
    .max(200)
    .optional()
    .describe(
      'Questions and the headings between them, in order. Without it, every field is asked but links and files',
    ),
  cover: color.nullable().optional().describe('The colour of the top of the form'),
  next: z
    .url({ protocol: /^https$/, error: 'Give an address that starts with https://' })
    .max(2_000)
    .nullable()
    .optional()
    .describe('Where people go after sending, https only'),
  again: z.boolean().optional().describe('Whether to offer sending another answer. It does if left out'),
  limit: z.int().min(1).max(1_000_000).nullable().optional().describe('How many answers it takes in all'),
  closes: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .describe('When it stops taking answers, such as 2026-01-31T18:00:00Z'),
  keeps: z.boolean().optional().describe('Offers people to keep unfinished answers in their own browser'),
}
type FormParts = { readonly [Part in keyof typeof formParts]?: z.output<(typeof formParts)[Part]> }
function formIn(
  base: Base,
  about: Pick<Form, 'id' | 'order' | 'table' | 'name'>,
  input: FormParts,
  held?: Held,
): Form | Refusal {
  const table = base.tables[about.table]
  if (table === undefined) return refuse('not_there', 'The table of this form is not there')
  const asked =
    input.questions ??
    fieldsOf(table)
      // What strangers can send or see beyond text is only asked by name.
      .filter((field) => canAsk(field) && field.kind !== 'files' && field.kind !== 'link')
      .map(({ id }, at) => ({ field: id, required: at === 0 }))
  const seen: string[] = [],
    links: string[] = []
  /** Conditions see only what was asked before them. */
  const conditionIn = (what: string, when: z.input<typeof whenInput>): Pick<Question, 'when'> | Refusal => {
    const rules = when === undefined ? undefined : filterIn(base, table, asFilter(when as Rule | Filter), held)
    if (isRefusal(rules)) return rules
    const all = rulesIn(rules)
    if (all.some((rule) => links.includes(rule.field)))
      return refuse('invalid', `${what} cannot depend on a link, only on other questions`)
    return all.some((rule) => !seen.includes(rule.field))
      ? refuse('invalid', `${what} can only depend on a question before it`)
      : whenOf(rules)
  }
  const questions = each<z.input<typeof questionInput> | z.input<typeof sectionInput>, Item>(asked, (item) => {
    if ('heading' in item) {
      const condition = conditionIn(item.heading || 'The section', item.when)
      return isRefusal(condition)
        ? condition
        : { heading: item.heading, text: item.text ?? '', page: item.page ?? false, ...condition }
    }
    const { field: key, when, options, takes, most, names, ...rest } = item,
      field = find('field', table.fields, key)
    if (isRefusal(field)) return field
    if (!canAsk(field)) return refuse('invalid', `A form cannot ask for ${field.name}`)
    if (seen.includes(field.id)) return refuse('invalid', `The form asks for ${field.name} twice`)
    const condition = conditionIn(field.name, when)
    if (isRefusal(condition)) return condition
    const isFiles = field.kind === 'files',
      isLink = field.kind === 'link'
    if (!isFiles && (takes ?? most) !== undefined) return refuse('invalid', `${field.name} does not hold files`)
    if (!isLink && names !== undefined) return refuse('invalid', `${field.name} is not a link`)
    if (isLink && names !== true)
      return refuse(
        'invalid',
        `${field.name} is a link to ${base.tables[field.table]?.name}. Set "names" to true if anyone with the link to the form may search the names of its records`,
      )
    if ((isFiles || isLink) && rest.hidden === true)
      return refuse('invalid', `${field.name} cannot be hidden, because an address cannot fill it in`)
    if (!hasOptions(field) && (options ?? rest.look) !== undefined)
      return refuse('invalid', `${field.name} has no options to choose from`)
    const offered =
      options === undefined || !hasOptions(field)
        ? undefined
        : each(options, (one) => {
            const option = find('option', field.options, one)
            return isRefusal(option) ? option : option.id
          })
    if (isRefusal(offered)) return offered
    seen.push(field.id)
    if (isLink) links.push(field.id)
    return {
      ...(rest as Pick<Question, 'label' | 'help' | 'hidden' | 'look'>),
      required: rest.required ?? false,
      field: field.id,
      ...condition,
      ...(offered === undefined ? {} : { options: offered }),
      ...(isFiles ? { takes: takes ?? 'any', ...(most === undefined ? {} : { most }) } : {}),
      ...(isLink ? { names: true } : {}),
    }
  })
  if (isRefusal(questions)) return questions
  return {
    ...about,
    name: input.name ?? about.name,
    intro: input.intro ?? '',
    thanks: input.thanks ?? 'Thank you. Your answers are in.',
    open: input.open ?? false,
    questions,
    ...(input.cover ? { cover: input.cover } : {}),
    ...(input.next ? { next: input.next } : {}),
    ...(input.again === undefined ? {} : { again: input.again }),
    ...(input.limit ? { limit: input.limit } : {}),
    ...(input.closes ? { closes: new Date(input.closes).toISOString() } : {}),
    ...(input.keeps === undefined ? {} : { keeps: input.keeps }),
  }
}
type Item = Form['questions'][number]
/** A condition as a question keeps it. One rule is kept as just that. */
function whenOf(filter: Filter | undefined): Pick<Question, 'when'> {
  const [first, ...others] = rulesIn(filter)
  return filter === undefined || first === undefined ? {} : { when: others.length === 0 ? first : filter }
}
/**
 * Questions without what they lost: their field, options that were deleted, and conditions on a question that
 * is gone or now comes later. A condition on a deleted option stays: without it a question nobody was asked
 * would suddenly be asked.
 */
export function mended(base: Base, tableId: string, items: readonly Item[]): readonly Item[] {
  const table = base.tables[tableId],
    seen: string[] = []
  if (table === undefined) return items
  const left = (when: Question['when']) =>
    whenOf(when === undefined ? undefined : keepRules(asFilter(when), (rule) => seen.includes(rule.field)))
  return items.flatMap((item): readonly Item[] => {
    if (isSection(item)) {
      const { when, ...rest } = item
      return [when === undefined ? item : { ...rest, ...left(when) }]
    }
    const field = table.fields[item.field]
    if (field === undefined || !isAsked(field, item)) return []
    const { when, options, look, takes, most, ...rest } = item,
      condition = left(when)
    // Nothing can depend on a link, whose records are not known where the form is filled in.
    if (field.kind !== 'link') seen.push(field.id)
    return [
      {
        ...rest,
        ...condition,
        ...(field.kind !== 'files' || takes === undefined ? {} : { takes, ...(most === undefined ? {} : { most }) }),
        ...(options === undefined || !hasOptions(field)
          ? {}
          : { options: options.filter((id) => field.options.some((option) => option.id === id)) }),
        ...(look === undefined || !hasOptions(field) ? {} : { look }),
      },
    ]
  })
}

const placeInput = z.strictObject({
  x: z.int().min(0).max(11),
  y: z.int().min(0).max(10_000),
  w: z.int().min(2).max(12),
  h: z.int().min(2).max(30),
})
const widgetInput = z.strictObject({
  id: widgetId.optional(),
  title: z.string().max(200),
  kind: z
    .enum([...chartKinds, 'text', 'header', 'button', 'review', 'form'])
    .describe(
      `${chartSays}. list shows records. header is the top of a page. button does something, form adds a record, and review goes through records one by one`,
    ),
  table: tableKey.optional().describe('Every kind but text, header and button needs one'),
  filter: filterInput.nullable().optional(),
  ...chartParts,
  sorts: z.array(sortInput).max(10).optional().describe('list and review: the order'),
  text: z.string().max(20_000).optional().describe('text: Markdown. header and button: a line below the title'),
  extension: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('text: the ID of an extension of the page that draws this instead. The text shows where it is missing'),
  ...pageParts,
  wide: z.boolean().default(false),
  place: placeInput
    .nullable()
    .optional()
    .describe('Where it stands on a grid of 12 columns, and its size. Widgets move up into free room'),
})
type WidgetInput = z.output<typeof widgetInput>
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
  icon: z.enum(pageIcons).nullable().optional(),
  group: z.string().trim().max(60).nullable().optional().describe('Pages of one group stand together under its name'),
  role: z
    .enum(roles)
    .nullable()
    .optional()
    .describe(
      'The lowest role the page is for. Others do not see it in their list. It is no permission: anyone who has the base can read what is in it',
    ),
}
/** What was set before, with what is given in its place. Null and an empty text take a setting away. */
const settingsOfPage = (
  given: { readonly [Part in keyof typeof pageSettings]?: z.output<(typeof pageSettings)[Part]> | undefined },
  old: Partial<Dashboard> = {},
): Partial<Dashboard> => {
  const [icon, group, role] = [
    given.icon === undefined ? old.icon : given.icon,
    given.group === undefined ? old.group : given.group,
    given.role === undefined ? old.role : given.role,
  ]
  return { ...(icon ? { icon } : {}), ...(group ? { group } : {}), ...(role ? { role } : {}) }
}
const dashboardFilters = z
  .array(z.strictObject({ table: tableKey, filter: filterInput }))
  .max(100)
  .optional()
  .describe('Filters for all widgets of a table at once')
/** One filter for each table. Those of a table that is gone go too. */
function wideFiltersIn(base: Base, given: z.output<typeof dashboardFilters>, old: Dashboard['filters'] = []) {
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
export const deleting = (thing: 'form' | 'dashboard' | 'workflow') =>
  edit(
    {
      name: `delete${thing[0]?.toUpperCase()}${thing.slice(1)}`,
      says: `Delete a ${thing}`,
      example: { [thing]: `The ${thing}` },
    },
    { [thing]: key } as Record<string, typeof key>,
    (puts, input) => {
      const found = find(
        thing,
        puts.base[`${thing}s`] as Readonly<Record<string, Form | Dashboard | Workflow>>,
        String(input[thing]),
      )
      if (isRefusal(found)) return found
      puts.set(`${thing}s/${found.id}`, null)
      return undefined
    },
  )

export const screenEdits = [
  edit(
    {
      name: 'addView',
      says: 'Add a way to look at a table: a grid, kanban, calendar, timeline, gallery, gantt, list, chart or map',
      example: { table: 'People', name: 'Pipeline', kind: 'kanban', group: 'Stage' },
    },
    { id: ownId, table: tableKey, name, kind: z.enum(viewKinds).default('grid'), ...viewParts },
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
    { table: tableKey, view: key, name: name.optional(), before, ...viewParts },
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
    { id: ownId, table: tableKey, view: key, name: name.optional() },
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
  edit(
    {
      name: 'addForm',
      says: 'Make a form that adds a record to a table. Open it to let anyone with the link send it',
      example: { table: 'People', name: 'Get in touch', open: true, questions: [{ field: 'Name', required: true }] },
    },
    { id: ownId, table: tableKey, ...formParts, name },
    (puts, { id: given, table: tableName, ...input }, context) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      const id = idFor(given, formId, 'm_', puts.base.forms, context)
      if (isRefusal(id)) return id
      const form = formIn(
        puts.base,
        { id, table: table.id, name: input.name, order: last(inOrder(puts.base.forms)) },
        input,
      )
      if (isRefusal(form)) return form
      puts.set(`forms/${id}`, form)
      return undefined
    },
  ),
  edit(
    {
      name: 'changeForm',
      says: 'Change a form. What is not named stays as it is',
      example: { form: 'Get in touch', open: false },
    },
    { form: key, ...formParts },
    (puts, { form: formName, ...input }) => {
      const old = find('form', puts.base.forms, formName)
      if (isRefusal(old)) return old
      const questions = mended(puts.base, old.table, old.questions) as unknown as FormParts['questions'],
        held = heldBy(...old.questions.map((item) => (isSection(item) || !item.when ? undefined : asFilter(item.when))))
      const { id, order, table, name } = old,
        form = formIn(puts.base, { id, order, table, name }, { ...old, questions, ...input }, held)
      if (isRefusal(form)) return form
      puts.set(`forms/${old.id}`, form)
      return undefined
    },
  ),
  deleting('form'),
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
      widgets: z.array(widgetInput).max(50).default([]),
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
      name: name.optional(),
      widgets: z.array(widgetInput).max(50).optional(),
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
      name: name.nullable().optional().describe('Null takes the name of the base'),
      color: color.nullable().optional(),
      opens: z.boolean().optional(),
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
