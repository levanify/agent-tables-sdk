import { z } from 'zod'
import {
  type Base,
  type Dashboard,
  dashboardId,
  type Field,
  type Filter,
  type Form,
  fieldsOf,
  formId,
  how,
  inOrder,
  isWorkedOut,
  name,
  type Rule,
  type Step,
  type Table,
  tests,
  type View,
  value,
  viewId,
  viewKinds,
  type Widget,
  type Workflow,
  type Written,
  widgetId,
  workflowId,
} from '../model.ts'
import { dayOf } from '../query.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { find, valueIn } from '../values.ts'
import {
  before,
  type Context,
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

const ruleInput = z.strictObject({
  field: fieldKey,
  test: z.enum(tests),
  value: value.optional().describe('Dates can be "today", "today+7" or "today-30"'),
})
export const filterInput = z.strictObject({
  match: z.enum(['all', 'any']).default('all'),
  rules: z.array(ruleInput).max(50),
})
export const sortInput = z.strictObject({ field: fieldKey, down: z.boolean().default(false) })
type RuleInput = z.output<typeof ruleInput>

function ruleIn(base: Base, table: Table, { field: key, test, value }: RuleInput): Rule | Refusal {
  const field = find('field', table.fields, key)
  if (isRefusal(field)) return field
  if (test === 'empty' || test === 'filled' || value === undefined) return { field: field.id, test }
  if (test === 'contains' || test === 'containsNot') return { field: field.id, test, value: String(value) }
  if (isWorkedOut(field) || dayOf(value) !== undefined) return { field: field.id, test, value }
  if (field.kind === 'choice' && Array.isArray(value)) {
    const ids: string[] = []
    for (const one of value) {
      const id = valueIn(base, field, one)
      if (isRefusal(id)) return id
      if (typeof id === 'string') ids.push(id)
    }
    return { field: field.id, test, value: ids }
  }
  const read = field.kind === 'checkbox' && value === false ? false : valueIn(base, field, value as string)
  return isRefusal(read) ? read : read === null ? { field: field.id, test } : { field: field.id, test, value: read }
}
export function filterIn(base: Base, table: Table, input: z.output<typeof filterInput> | Filter): Filter | Refusal {
  const rules: Rule[] = []
  for (const given of input.rules) {
    const rule = ruleIn(base, table, given as RuleInput)
    if (isRefusal(rule)) return rule
    rules.push(rule)
  }
  return { match: input.match, rules }
}
/** Turns each name into an ID, or says which one is wrong. */
function each<From, To>(list: readonly From[], turn: (one: From) => To | Refusal): readonly To[] | Refusal {
  const done: To[] = []
  for (const one of list) {
    const next = turn(one)
    if (isRefusal(next)) return next
    done.push(next)
  }
  return done
}
const idOf = (table: Table) => (key: string) => {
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
  group: fieldKey.nullable().optional().describe('grid: makes groups. kanban: the choice field that makes the lanes'),
  start: fieldKey.nullable().optional().describe('calendar and timeline: the date field'),
  end: fieldKey.nullable().optional().describe('timeline: the date field where it ends'),
  widths: z.record(z.string(), z.number().min(60).max(1_000)).optional(),
}
type ViewParts = { readonly [Part in keyof typeof viewParts]?: z.output<(typeof viewParts)[Part]> }
const isDay = (field: Field) => field.kind === 'date' || field.kind === 'madeAt'
function viewIn(
  base: Base,
  table: Table,
  about: Pick<View, 'id' | 'name' | 'order' | 'kind'>,
  { filter, sorts = [], hidden = [], group, start, end, widths = {} }: ViewParts,
): View | Refusal {
  const fields = fieldsOf(table),
    toId = idOf(table)
  const rules = filter === undefined || filter === null ? undefined : filterIn(base, table, filter),
    order = sortsIn(table, sorts),
    out = each(hidden, toId),
    by = group ?? (about.kind === 'kanban' ? fields.find(({ kind }) => kind === 'choice')?.id : undefined),
    from = start ?? (about.kind === 'calendar' || about.kind === 'timeline' ? fields.find(isDay)?.id : undefined),
    places = each([by, from, end ?? undefined], (one) => (one === undefined ? '' : toId(one)))
  if (isRefusal(rules)) return rules
  if (isRefusal(order)) return order
  if (isRefusal(out)) return out
  if (isRefusal(places)) return places
  const [groupId = '', startId = '', endId = ''] = places
  if (about.kind === 'kanban' && table.fields[groupId]?.kind !== 'choice')
    return refuse('invalid', 'A kanban view needs a choice field for its lanes')
  for (const id of [startId, endId]) {
    const field = table.fields[id]
    if (field !== undefined && !isDay(field)) return refuse('invalid', `${field.name} is not a date`)
  }
  if ((about.kind === 'calendar' || about.kind === 'timeline') && startId === '')
    return refuse('invalid', `A ${about.kind} needs a date field`)
  return {
    ...about,
    sorts: order,
    hidden: out,
    widths: Object.fromEntries(Object.entries(widths).filter(([id]) => table.fields[id] !== undefined)),
    ...(rules === undefined || rules.rules.length === 0 ? {} : { filter: rules }),
    ...(groupId === '' ? {} : { group: groupId }),
    ...(startId === '' ? {} : { start: startId }),
    ...(endId === '' ? {} : { end: endId }),
  }
}

const questionInput = z.strictObject({
  field: fieldKey,
  label: z.string().max(300).optional(),
  help: z.string().max(1_000).optional(),
  required: z.boolean().default(false),
  when: ruleInput.optional().describe('Ask only when an earlier answer passes this'),
})
const formParts = {
  name: name.optional(),
  intro: z.string().max(5_000).optional(),
  thanks: z.string().max(1_000).optional(),
  open: z.boolean().optional().describe('Whether anyone with the link can send it'),
  questions: z.array(questionInput).max(200).optional().describe('In order. Without it, every field is asked'),
}
type FormParts = { readonly [Part in keyof typeof formParts]?: z.output<(typeof formParts)[Part]> }
function formIn(base: Base, about: Pick<Form, 'id' | 'order' | 'table' | 'name'>, input: FormParts): Form | Refusal {
  const table = base.tables[about.table]
  if (table === undefined) return refuse('not_there', 'The table of this form is not there')
  // People outside cannot see the records a link would offer, so links are not asked.
  const canAsk = (field: Field) => !isWorkedOut(field) && field.kind !== 'link'
  const asked =
    input.questions ??
    fieldsOf(table)
      .filter(canAsk)
      .map(({ id }, at) => ({ field: id, required: at === 0 }))
  const seen: string[] = []
  const questions = each(asked, ({ field: key, when, ...rest }: z.input<typeof questionInput>) => {
    const field = find('field', table.fields, key)
    if (isRefusal(field)) return field
    if (!canAsk(field)) return refuse('invalid', `A form cannot ask for ${field.name}`)
    if (seen.includes(field.id)) return refuse('invalid', `The form asks for ${field.name} twice`)
    const rule = when === undefined ? undefined : ruleIn(base, table, when as RuleInput)
    if (isRefusal(rule)) return rule
    if (rule !== undefined && !seen.includes(rule.field))
      return refuse('invalid', `${field.name} can only depend on a question before it`)
    seen.push(field.id)
    return { ...rest, required: rest.required ?? false, field: field.id, ...(rule === undefined ? {} : { when: rule }) }
  })
  if (isRefusal(questions)) return questions
  return {
    ...about,
    name: input.name ?? about.name,
    intro: input.intro ?? '',
    thanks: input.thanks ?? 'Thank you. Your answers are in.',
    open: input.open ?? false,
    questions: questions as Form['questions'],
  }
}

const widgetInput = z.strictObject({
  id: widgetId.optional(),
  title: z.string().max(200),
  kind: z.enum(['number', 'bars', 'line', 'pie']),
  table: tableKey,
  filter: filterInput.nullable().optional(),
  by: fieldKey.nullable().optional().describe('The field whose values make the bars, points or slices'),
  measure: z
    .strictObject({ how: how.exclude(['list']), field: fieldKey.nullable().optional() })
    .default({ how: 'count' }),
  wide: z.boolean().default(false),
})
function widgetIn(base: Base, input: z.output<typeof widgetInput>, context: Context): Widget | Refusal {
  const table = tableIn(base, input.table)
  if (isRefusal(table)) return table
  const toId = idOf(table),
    filter = input.filter === undefined || input.filter === null ? undefined : filterIn(base, table, input.filter),
    by = input.by === undefined || input.by === null ? undefined : toId(input.by),
    of = input.measure.field === undefined || input.measure.field === null ? undefined : toId(input.measure.field)
  if (isRefusal(filter)) return filter
  if (isRefusal(by)) return by
  if (isRefusal(of)) return of
  if (input.kind !== 'number' && by === undefined)
    return refuse('invalid', `"${input.title}" needs a field to split by`)
  if (input.measure.how !== 'count' && of === undefined)
    return refuse('invalid', `"${input.title}" needs a field to take the ${input.measure.how} of`)
  return {
    id: input.id ?? context.id('g_'),
    title: input.title,
    kind: input.kind,
    table: table.id,
    ...(filter === undefined ? {} : { filter }),
    ...(by === undefined ? {} : { by }),
    measure: { how: input.measure.how, ...(of === undefined ? {} : { field: of }) },
    wide: input.wide,
  }
}

const writtenInput = z
  .union([
    z.strictObject({ value: z.json() }),
    z.strictObject({ from: fieldKey }),
    z.strictObject({ record: z.literal(true) }),
    value,
  ])
  .describe(
    'A value, {"from": field} to copy a field of the record that set this off, or {"record": true} to link to it',
  )
const writesInput = z.record(z.string(), writtenInput)
const stepInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('set'), values: writesInput }),
  z.strictObject({ kind: z.literal('add'), table: tableKey, values: writesInput }),
  z.strictObject({ kind: z.literal('send'), url: z.url({ protocol: /^https?$/ }).max(2_000) }),
])
const workflowParts = {
  name: name.optional(),
  on: z.boolean().optional(),
  when: z
    .enum(['added', 'matches', 'submitted'])
    .optional()
    .describe('added: a record is new. matches: a record comes to pass the filter. submitted: a form is sent'),
  filter: filterInput.nullable().optional(),
  steps: z
    .array(stepInput)
    .max(20)
    .optional()
    .describe('set: write fields of the record. add: make a record. send: post the record as JSON to an address'),
}
type WorkflowParts = { readonly [Part in keyof typeof workflowParts]?: z.output<(typeof workflowParts)[Part]> }
function writesIn(
  base: Base,
  source: Table,
  target: Table,
  given: z.output<typeof writesInput>,
): Readonly<Record<string, Written>> | Refusal {
  const writes: Record<string, Written> = {}
  for (const [key, input] of Object.entries(given)) {
    const field = find('field', target.fields, key)
    if (isRefusal(field)) return field
    if (isWorkedOut(field)) return refuse('invalid', `${field.name} is worked out by itself and cannot be written`)
    if (typeof input === 'object' && !Array.isArray(input) && 'from' in input) {
      const from = idOf(source)(input.from)
      if (isRefusal(from)) return from
      writes[field.id] = { from }
    } else if (typeof input === 'object' && 'record' in input) {
      if (field.kind !== 'link' || field.table !== source.id)
        return refuse('invalid', `${field.name} does not link to ${source.name}`)
      writes[field.id] = { record: true }
    } else {
      const wanted = typeof input === 'object' && 'value' in input ? input.value : (input as z.output<typeof value>)
      const day = dayOf(wanted)
      const read = day !== undefined && field.kind === 'date' ? String(wanted) : valueIn(base, field, wanted)
      if (isRefusal(read)) return read
      writes[field.id] = { value: read ?? '' }
    }
  }
  return writes
}
function workflowIn(
  base: Base,
  about: Pick<Workflow, 'id' | 'order' | 'table' | 'name'>,
  input: WorkflowParts,
): Workflow | Refusal {
  const table = base.tables[about.table]
  if (table === undefined) return refuse('not_there', 'The table of this workflow is not there')
  const filter = input.filter === undefined || input.filter === null ? undefined : filterIn(base, table, input.filter)
  if (isRefusal(filter)) return filter
  const when = input.when ?? 'added'
  if (when === 'matches' && (filter?.rules.length ?? 0) === 0)
    return refuse('invalid', 'Say in the filter what a record has to match')
  const steps = each<z.output<typeof stepInput>, Step>(input.steps ?? [], (step) => {
    if (step.kind === 'send') return step
    const target = step.kind === 'set' ? table : tableIn(base, step.table)
    if (isRefusal(target)) return target
    const values = writesIn(base, table, target, step.values)
    if (isRefusal(values)) return values
    return step.kind === 'set' ? { kind: 'set', values } : { kind: 'add', table: target.id, values }
  })
  if (isRefusal(steps)) return steps
  return {
    ...about,
    name: input.name ?? about.name,
    on: input.on ?? true,
    when,
    ...(filter === undefined || filter.rules.length === 0 ? {} : { filter }),
    steps,
  }
}

const deleting = (thing: 'form' | 'dashboard' | 'workflow') =>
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
      says: 'Add a way to look at a table: a grid, kanban, calendar, timeline or gallery',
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
      const view = viewIn(puts.base, table, { id, name, kind, order: last(views) }, input)
      if (isRefusal(view)) return view
      puts.set(`tables/${table.id}/views/${id}`, view)
      return undefined
    },
  ),
  edit(
    {
      name: 'changeView',
      says: 'Rename, move, filter, sort or set up a view. What is not named stays as it is',
      example: {
        table: 'People',
        view: 'All records',
        filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
        sorts: [{ field: 'Name', down: false }],
      },
    },
    { table: tableKey, view: key, name: name.optional(), before, ...viewParts },
    (puts, { table: tableName, view: viewName, name, before: target, ...input }) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      const old = find('view', table.views, viewName)
      if (isRefusal(old)) return old
      const orders = target === undefined ? undefined : placeBefore(inOrder(table.views), [old.id], target)
      if (isRefusal(orders)) return orders
      for (const [id, order] of orders ?? []) if (id !== old.id) puts.set(`tables/${table.id}/views/${id}/order`, order)
      const { id, kind, filter, sorts, group, start, end } = old,
        // What a deleted field left behind goes with the next change.
        has = (field: string) => table.fields[field] !== undefined
      const rules = filter?.rules.filter((rule) => has(rule.field)) ?? []
      const kept = {
        ...(rules.length === 0
          ? {}
          : { filter: { match: filter?.match ?? ('all' as const), rules: rules as RuleInput[] } }),
        sorts: sorts.filter((sort) => has(sort.field)),
        hidden: old.hidden.filter(has),
        widths: old.widths,
        ...(group !== undefined && has(group) ? { group } : {}),
        ...(start !== undefined && has(start) ? { start } : {}),
        ...(end !== undefined && has(end) ? { end } : {}),
      }
      const view = viewIn(
        puts.base,
        table,
        { id, kind, name: name ?? old.name, order: orders?.get(id) ?? old.order },
        { ...kept, ...input },
      )
      if (isRefusal(view)) return view
      puts.set(`tables/${table.id}/views/${id}`, view)
      return undefined
    },
  ),
  edit(
    { name: 'deleteView', says: 'Delete a view. Its records stay', example: { table: 'People', view: 'Pipeline' } },
    { table: tableKey, view: key },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const view = find('view', table.views, input.view)
      if (isRefusal(view)) return view
      if (Object.keys(table.views).length === 1) return refuse('invalid', 'A table keeps at least one view')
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
      const fields = puts.base.tables[old.table]?.fields ?? {}
      const questions = old.questions
        .filter((question) => fields[question.field] !== undefined)
        .map(({ when, ...question }) =>
          when === undefined || fields[when.field] === undefined ? question : { ...question, when },
        ) as FormParts['questions']
      const form = formIn(puts.base, old, { ...old, questions, ...input })
      if (isRefusal(form)) return form
      puts.set(`forms/${old.id}`, form)
      return undefined
    },
  ),
  deleting('form'),
  edit(
    {
      name: 'addDashboard',
      says: 'Make a dashboard of numbers and charts',
      example: {
        name: 'Overview',
        widgets: [{ title: 'People by stage', kind: 'bars', table: 'People', by: 'Stage', measure: { how: 'count' } }],
      },
    },
    { id: ownId, name, widgets: z.array(widgetInput).max(50).default([]) },
    (puts, { id: given, name, widgets: input }, context) => {
      const id = idFor(given, dashboardId, 'd_', puts.base.dashboards, context)
      if (isRefusal(id)) return id
      const widgets = each(input, (one) => widgetIn(puts.base, one, context))
      if (isRefusal(widgets)) return widgets
      puts.set(`dashboards/${id}`, { id, name, order: last(inOrder(puts.base.dashboards)), widgets })
      return undefined
    },
  ),
  edit(
    {
      name: 'changeDashboard',
      says: 'Rename a dashboard or replace its widgets with a new list',
      example: { dashboard: 'Overview', widgets: [{ title: 'People', kind: 'number', table: 'People' }] },
    },
    { dashboard: key, name: name.optional(), widgets: z.array(widgetInput).max(50).optional() },
    (puts, { dashboard, name, widgets: input }, context) => {
      const old = find('dashboard', puts.base.dashboards, dashboard)
      if (isRefusal(old)) return old
      const widgets = input === undefined ? old.widgets : each(input, (one) => widgetIn(puts.base, one, context))
      if (isRefusal(widgets)) return widgets
      if (new Set(widgets.map(({ id }) => id)).size !== widgets.length)
        return refuse('invalid', 'Two widgets have the same ID')
      puts.set(`dashboards/${old.id}`, { ...old, name: name ?? old.name, widgets })
      return undefined
    },
  ),
  deleting('dashboard'),
  edit(
    {
      name: 'addWorkflow',
      says: 'Make something happen by itself when a record is added, comes to match a filter, or a form is sent',
      example: {
        name: 'Plan a call with new leads',
        table: 'People',
        when: 'matches',
        filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
        steps: [{ kind: 'add', table: 'Tasks', values: { Name: 'Call', Person: { record: true } } }],
      },
    },
    { id: ownId, table: tableKey, ...workflowParts, name },
    (puts, { id: given, table: tableName, ...input }, context) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      const id = idFor(given, workflowId, 'w_', puts.base.workflows, context)
      if (isRefusal(id)) return id
      const about = { id, table: table.id, name: input.name, order: last(inOrder(puts.base.workflows)) }
      const workflow = workflowIn(puts.base, about, input)
      if (isRefusal(workflow)) return workflow
      puts.set(`workflows/${id}`, workflow)
      return undefined
    },
  ),
  edit(
    {
      name: 'changeWorkflow',
      says: 'Change a workflow, or turn it on or off. What is not named stays as it is',
      example: { workflow: 'Plan a call with new leads', on: false },
    },
    { workflow: key, ...workflowParts },
    (puts, { workflow: workflowName, ...input }) => {
      const old = find('workflow', puts.base.workflows, workflowName)
      if (isRefusal(old)) return old
      // Turning it off must work even when a field it needs is gone.
      if (input.on === false && Object.keys(input).length === 1) {
        puts.set(`workflows/${old.id}/on`, false)
        return undefined
      }
      const { id, table, name, order, on, when, filter, steps } = old,
        kept = { on, when, filter, steps } as unknown as WorkflowParts
      const workflow = workflowIn(puts.base, { id, table, name, order }, { ...kept, ...input })
      if (isRefusal(workflow)) return workflow
      puts.set(`workflows/${old.id}`, workflow)
      return undefined
    },
  ),
  deleting('workflow'),
]
