import { promptShown } from './ai.ts'
import { baselineIn, baselinesOf, slippedIn } from './baselines.ts'
import { optionsIn } from './cells.ts'
import { threadsOf } from './comments.ts'
import { given } from './edits/field-options.ts'
import { filterIn, sortsIn } from './edits/rules.ts'
import { formulaShown } from './edits/tables.ts'
import { fitting, templatesOf } from './edits/templates.ts'
import { describeExtras } from './edits/view-extras.ts'
import { hasOptions, isSection } from './forms.ts'
import { afterStep, isMixed, mixedShown, type Scope, scopeOf, sourceOf } from './mixed.ts'
import {
  type Base,
  type ChartWidget,
  type Dashboard,
  type Deed,
  type Field,
  type Filter,
  fieldsOf,
  inOrder,
  isWorkedOut,
  type Measure,
  type Question,
  type Rule,
  type Sort,
  type Step,
  type Table,
  type Template,
  type Value,
  type ViewChart,
  type Widget,
  type Written,
} from './model.ts'
import { problemsOf, reviewFor, tableOf } from './pages.ts'
import { authorName, peopleHere, personName } from './people.ts'
import { groups, measured, query } from './query.ts'
import { isRefusal, type Refusal } from './refusal.ts'
import { summaryIn } from './summaries.ts'
import type { Json } from './tree.ts'
import { find, readable, ruleField } from './values.ts'
import { colorByOf, fieldsIn, groupsOf, type ViewSettings } from './views.ts'

const nameIn = (table: Table | undefined, field: string | undefined): string | undefined =>
  field === undefined ? undefined : table?.fields[field]?.name
/** A field with everything that can be set about it. */
const describeField = (base: Base, table: Table, field: Field) => ({
  ...describeKind(base, table, field),
  ...(field.description === undefined ? {} : { description: field.description }),
  ...('default' in field && field.default !== undefined
    ? { default: describeDefault(base, field, field.default) }
    : {}),
  ...('unique' in field && field.unique === true ? { unique: true } : {}),
  ...(field.synced === true ? { synced: true } : {}),
  /** Nobody can write its values. */
  ...(isWorkedOut(field) ? { workedOut: true } : {}),
  ...('ai' in field && field.ai !== undefined
    ? { ai: { prompt: promptShown(table, field.ai), when: field.ai.when } }
    : {}),
})
function describeDefault(base: Base, field: Field, value: Value) {
  const names = (list: readonly string[]) =>
    field.kind === 'person'
      ? list.map((id) => (id === 'me' ? 'me' : { id, name: personName(base, id) }))
      : field.kind === 'choice' || field.kind === 'choices'
        ? list.flatMap((id) => field.options.find((option) => option.id === id)?.name ?? [])
        : list
  return Array.isArray(value) ? names(value) : field.kind === 'choice' ? names([String(value)])[0] : value
}
/** The linked table is where the fields of the filter are. */
function describeKind(base: Base, table: Table, field: Field) {
  const { id, name, kind } = field
  switch (field.kind) {
    case 'long':
      return { id, name, kind, ...(field.rich === true ? { rich: true } : {}) }
    case 'rating':
      return { id, name, kind, most: field.most ?? 5, icon: field.icon ?? 'star' }
    case 'counter':
      return { id, name, kind, ...given({ prefix: field.prefix, digits: field.digits }) }
    case 'person':
      return { id, name, kind, many: field.many }
    case 'duration':
      return { id, name, kind, seconds: field.seconds }
    case 'barcode':
      return { id, name, kind, code: field.code }
    case 'button':
      return { id, name, kind, label: field.label, address: formulaShown(table, { formula: field.address }) }
    case 'changedAt':
    case 'changedBy':
      return {
        id,
        name,
        kind,
        ...(field.fields === undefined ? {} : { fields: field.fields.flatMap((one) => nameIn(table, one) ?? []) }),
      }
    case 'choice':
    case 'choices':
      return { id, name, kind, options: field.options.map((option) => option.name) }
    case 'number':
      return {
        id,
        name,
        kind,
        format: field.format,
        decimals: field.decimals,
        ...(field.format === 'money' ? { symbol: field.symbol } : {}),
        ...given({ grouped: field.grouped, bar: field.bar, lowest: field.lowest, highest: field.highest }),
      }
    case 'date':
      return { id, name, kind, time: field.time, ...given({ look: field.look, half: field.half }) }
    case 'link':
      return {
        id,
        name,
        kind,
        table: base.tables[field.table]?.name,
        ...given({ single: field.single }),
        ...describeFilter(base, base.tables[field.table], field.filter),
      }
    case 'lookup':
    case 'rollup': {
      const link = table.fields[field.link],
        target = link?.kind === 'link' ? base.tables[link.table] : undefined
      return {
        id,
        name,
        kind,
        link: link?.name,
        field: nameIn(target, field.field),
        ...(field.kind === 'rollup' ? { how: field.how } : {}),
        ...describeFilter(base, target, field.filter),
      }
    }
    case 'match': {
      const target = base.tables[field.table]
      return {
        id,
        name,
        kind,
        table: target?.name,
        pairs: field.pairs.map(({ here, there }) => ({ here: nameIn(table, here), there: nameIn(target, there) })),
        field: nameIn(target, field.field),
        ...given({ how: field.how }),
        ...describeFilter(base, target, field.filter),
      }
    }
    case 'formula':
      return { id, name, kind, formula: formulaShown(table, field) }
    default:
      return { id, name, kind }
  }
}
function describeRule(base: Base, table: Table | undefined, { field: id, test, value, to }: Rule) {
  const found = table?.fields[id],
    field = table === undefined || found === undefined ? undefined : ruleField(base, table, found),
    shown =
      field?.kind === 'person'
        ? (Array.isArray(value) ? value : [value]).map((one) => nameToFind(base, one))
        : field?.kind === 'choice' || field?.kind === 'choices'
          ? (Array.isArray(value) ? value : [value]).map(
              (one) => field.options.find((option) => option.id === one)?.name ?? one,
            )
          : undefined
  const said = shown === undefined || test === 'contains' ? value : Array.isArray(value) ? shown : shown[0]
  return {
    field: field === undefined ? id : field.name,
    test,
    ...(said === undefined ? {} : { value: said }),
    ...(to === undefined ? {} : { to }),
  }
}
/** A name if it finds only this person, and the ID if not. */
const nameToFind = (base: Base, id: Json | undefined): Json | undefined => {
  const same = peopleHere(base).filter(({ name }) => name === personName(base, String(id)))
  return same.length === 1 ? same[0]?.name : id
}
const describeRules = (base: Base, table: Table | undefined, { match, rules, groups }: Filter): object => ({
  match,
  rules: rules.map((rule) => describeRule(base, table, rule)),
  ...(groups === undefined ? {} : { groups: groups.map((group) => describeRules(base, table, group)) }),
})
const describeFilter = (base: Base, table: Table | undefined, filter: Filter | undefined) =>
  filter === undefined ? {} : { filter: describeRules(base, table, filter) }
function describeSettings(base: Base, table: Table, view: ViewSettings) {
  const { hideEmptyGroups, rowHeight, summaries, frozen, fieldOrder, locked } = view,
    by = groupsOf(table, view),
    colors = colorByOf(table, view)
  const sums = Object.keys(summaries ?? {}).flatMap((id) => {
    const field = table.fields[id],
      kind = field === undefined ? undefined : summaryIn(base, table, view, field)
    return field === undefined || kind === undefined ? [] : [[field.name, kind] as const]
  })
  return {
    ...(by.length === 0 ? {} : { groups: by.map(({ field, down }) => ({ field: nameIn(table, field), down })) }),
    ...(hideEmptyGroups === undefined ? {} : { hideEmptyGroups }),
    ...(rowHeight === undefined ? {} : { rowHeight }),
    ...(colors === undefined
      ? {}
      : {
          colorBy:
            'field' in colors
              ? { field: nameIn(table, colors.field) }
              : {
                  conditions: colors.conditions.map(({ filter, color, field }) => ({
                    ...describeFilter(base, table, filter),
                    color,
                    ...(field === undefined ? {} : { field: nameIn(table, field) }),
                  })),
                },
        }),
    ...(sums.length === 0 ? {} : { summaries: Object.fromEntries(sums) }),
    ...(frozen === undefined ? {} : { frozen }),
    ...(fieldOrder === undefined ? {} : { fieldOrder: fieldOrder.flatMap((one) => nameIn(table, one) ?? []) }),
    ...(locked === undefined ? {} : { locked }),
  }
}
const describeWhen = (base: Base, table: Table | undefined, when: Question['when']) =>
  when === undefined
    ? {}
    : { when: 'rules' in when ? describeFilter(base, table, when).filter : describeRule(base, table, when) }
function describeQuestion(base: Base, table: Table | undefined, { field: id, when, options, ...rest }: Question) {
  const field = table?.fields[id]
  return {
    field: field?.name,
    ...rest,
    ...(options === undefined || field === undefined || !hasOptions(field)
      ? {}
      : { options: field.options.filter((option) => options.includes(option.id)).map(({ name }) => name) }),
    ...describeWhen(base, table, when),
  }
}
function describeChart<Chart extends ViewChart | ChartWidget>(table: Table | undefined, chart: Chart) {
  const { by, split, x, y, compare, measure, line, ...rest } = chart,
    named = Object.entries({ by, split, x, y }).flatMap(([part, id]) =>
      id === undefined ? [] : [[part, nameIn(table, id)] as const],
    )
  const measured = ({ how, field }: Measure) => ({
    how,
    ...(field === undefined ? {} : { field: nameIn(table, field) }),
  })
  return {
    ...rest,
    ...Object.fromEntries(named),
    ...(compare === undefined ? {} : { compare: { field: nameIn(table, compare.field), every: compare.every } }),
    measure: measured(measure),
    ...(line === undefined ? {} : { line: measured(line) }),
  }
}
function describeWidget(base: Base, page: Dashboard, widget: Widget): object {
  if (widget.kind === 'text' || widget.kind === 'header') return widget
  const review = reviewFor(page, widget),
    link = nameIn(base.tables[tableOf(widget)], widget.follows?.link),
    { follows: _follows, ...own } = widget,
    follows =
      widget.follows === undefined
        ? {}
        : { follows: { widget: review?.id ?? widget.follows.widget, ...(link === undefined ? {} : { link }) } }
  if (own.kind === 'button') return { ...own, does: describeDeed(base, own.does), ...follows }
  const table = base.tables[own.table],
    about = { table: table?.name, ...follows }
  if (own.kind === 'form')
    return {
      ...own,
      ...about,
      fields: describeFields(table, own.fields),
      ...(own.values === undefined ? {} : { values: describeWritable(base, table, own.values) }),
    }
  const shown = {
    ...about,
    ...describeFilter(base, table, own.filter),
    ...(own.sorts === undefined
      ? {}
      : { sorts: own.sorts.map(({ field, down }) => ({ field: nameIn(table, field), down })) }),
  }
  if (own.kind === 'review')
    return {
      ...own,
      ...shown,
      fields: describeFields(table, own.fields),
      ...(own.buttons === undefined
        ? {}
        : { buttons: own.buttons.map((one) => ({ ...one, values: describeWritable(base, table, one.values) })) }),
    }
  return {
    ...describeChart(table, own),
    ...shown,
    ...(own.fields === undefined ? {} : { fields: own.fields.flatMap((one) => nameIn(table, one) ?? []) }),
  }
}
/** Fields with their settings. One that is gone is left out. */
const describeFields = (table: Table | undefined, fields: readonly { readonly field: string }[]) =>
  fields.flatMap((one) => {
    const name = nameIn(table, one.field)
    return name === undefined ? [] : [{ ...one, field: name }]
  })
/** Values of a page as they can be written back. What was deleted is left out, and a blank is null. */
const describeWritable = (base: Base, table: Table | undefined, values: Readonly<Record<string, Value>>) =>
  Object.fromEntries(
    Object.entries(values).flatMap(([id, value]) => {
      const field = table?.fields[id]
      if (
        field === undefined ||
        ((field.kind === 'choice' || field.kind === 'choices') && value !== '' && optionsIn(field, value).length === 0)
      )
        return []
      return [[field.name, value === '' ? null : describeRule(base, table, { field: id, test: 'is', value }).value]]
    }),
  )
const describeDeed = (base: Base, does: Deed): object => {
  switch (does.kind) {
    case 'run':
      return { ...does, workflow: base.workflows[does.workflow]?.name ?? does.workflow }
    case 'page':
      return { ...does, page: base.dashboards[does.page]?.name ?? does.page }
    case 'add': {
      const table = base.tables[does.table]
      return { ...does, table: table?.name ?? does.table, values: describeWritable(base, table, does.values) }
    }
    case 'open':
      return does
  }
}
const describeWritten = (
  base: Base,
  scope: Scope,
  values: Readonly<Record<string, Written>>,
  target: Table | undefined,
) =>
  Object.fromEntries(
    Object.entries(values).map(([id, written]) => [
      nameIn(target, id) ?? id,
      'from' in written
        ? { ...written, from: nameIn(sourceOf(scope, written.of), written.from) ?? written.from }
        : 'text' in written
          ? { text: mixedShown(scope, written.text) }
          : 'record' in written
            ? written
            : typeof written.value === 'string' && isMixed(written.value)
              ? written
              : (describeRule(base, target, { field: id, test: 'is', value: written.value }).value ?? null),
    ]),
  )
/** The steps of a workflow in names, each seeing the ones before it. */
function describeSteps(base: Base, start: Scope, steps: readonly Step[]): readonly object[] {
  let scope = start
  return steps.map((step) => {
    const said = describeStep(base, scope, step)
    scope = afterStep(base, scope, step)
    return said
  })
}
const describeTexts = (scope: Scope, texts: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, mixedShown(scope, text)]))
function describeStep(base: Base, scope: Scope, step: Step): object {
  switch (step.kind) {
    case 'set':
      return { ...step, values: describeWritten(base, scope, step.values, scope.table) }
    case 'add': {
      const target = base.tables[step.table]
      return { ...step, table: target?.name ?? step.table, values: describeWritten(base, scope, step.values, target) }
    }
    case 'find': {
      const table = base.tables[step.table],
        { equals, sorts, filter, ...rest } = step
      return {
        ...rest,
        table: table?.name ?? step.table,
        ...describeFilter(base, table, filter),
        ...(equals === undefined ? {} : { equals: describeWritten(base, scope, equals, table) }),
        ...(sorts.length === 0
          ? {}
          : { sorts: sorts.map(({ field, down }) => ({ field: nameIn(table, field) ?? field, down })) }),
      }
    }
    case 'change': {
      const source = sourceOf(scope, step.of),
        link = step.link === undefined ? undefined : source?.fields[step.link],
        target = step.link === undefined ? source : link?.kind === 'link' ? base.tables[link.table] : undefined
      return {
        ...step,
        ...(step.link === undefined ? {} : { link: link?.name ?? step.link }),
        values: describeWritten(base, scope, step.values, target),
      }
    }
    case 'delete':
      return step
    case 'comment':
      return { ...step, text: mixedShown(scope, step.text) }
    case 'email':
      return {
        ...step,
        to: mixedShown(scope, step.to),
        subject: mixedShown(scope, step.subject),
        text: mixedShown(scope, step.text),
      }
    case 'app':
      return { ...step, fields: describeTexts(scope, step.fields) }
    case 'script':
      return { ...step, input: describeTexts(scope, step.input) }
    case 'send':
      return {
        ...step,
        url: mixedShown(scope, step.url),
        ...(step.headers === undefined ? {} : { headers: describeTexts(scope, step.headers) }),
        ...(step.body === undefined ? {} : { body: mixedShown(scope, step.body) }),
      }
    case 'if': {
      const { filter, text, is, ...rest } = step
      return {
        ...rest,
        ...describeFilter(base, sourceOf(scope, step.of), filter),
        ...(text === undefined ? {} : { text: mixedShown(scope, text), is: mixedShown(scope, is ?? '') }),
        yes: describeSteps(base, scope, step.yes),
        no: describeSteps(base, scope, step.no),
      }
    }
    case 'repeat':
      return { ...step, steps: describeSteps(base, scope, step.steps) }
  }
}

const describeValues = (base: Base, table: Table, values: Template['values']) =>
  Object.fromEntries(
    fitting(base, table, values).map(([field, value]) => [
      field.name,
      describeRule(base, table, { field: field.id, test: 'is', value }).value,
    ]),
  )
const describeTemplates = (base: Base, table: Table) => {
  const templates = templatesOf(table).map(({ id, name, values, linked }) => ({
    id,
    name,
    values: describeValues(base, table, values),
    linked: linked.flatMap(({ field: link, values }) => {
      const field = table.fields[link],
        target = field?.kind === 'link' ? base.tables[field.table] : undefined
      return field === undefined || target === undefined
        ? []
        : [{ field: field.name, values: describeValues(base, target, values) }]
    }),
  }))
  return templates.length === 0 ? {} : { templates }
}
/** Plans as they were once. The records of a view that shows one say how many days they slipped. */
const describeBaselines = (table: Table) => {
  const plans = baselinesOf(table).map(({ id, name, at, start, end, days }) => ({
    id,
    name,
    at,
    start: nameIn(table, start),
    ...(end === undefined ? {} : { end: nameIn(table, end) }),
    records: Object.keys(days).length,
  }))
  return plans.length === 0 ? {} : { baselines: plans }
}

function describePage(base: Base, page: Dashboard) {
  const { id, name, widgets, filters, order: _order, ...settings } = page,
    problems = problemsOf(base, page)
  return {
    id,
    name,
    ...settings,
    ...(filters === undefined
      ? {}
      : {
          filters: filters.map(({ table, filter }) => ({
            table: base.tables[table]?.name ?? table,
            ...describeFilter(base, base.tables[table], filter),
          })),
        }),
    widgets: widgets.map((widget) => describeWidget(base, page, widget)),
    /** What was deleted and is missed on the page. */
    ...(problems.length === 0 ? {} : { problems }),
  }
}
/** Everything about a base but its records, in names an agent can write back. */
/** Who sees and changes what, the way setAccess takes it. Whoever does not see all of it only gets what they cannot change. */
function describeAccess({ access, fields }: Table) {
  if (access === undefined) return {}
  const { see, records, fields: rules = {} } = access,
    named = Object.entries(rules).flatMap(([id, rule]) => {
      const field = fields[id]
      return field === undefined ? [] : [[field.name, rule] as const]
    })
  return {
    access: {
      ...given({ see }),
      ...(records === undefined
        ? {}
        : { records: { below: records.below, by: records.by.map((id) => fields[id]?.name ?? id) } }),
      ...(named.length === 0 ? {} : { fields: Object.fromEntries(named) }),
    },
  }
}
export function describeBase(base: Base) {
  return {
    /** Who can be put in a person field. */
    ...(base.people === undefined ? {} : { people: peopleHere(base).map(({ id, name }) => ({ id, name })) }),
    ...(base.zone === undefined ? {} : { timeZone: base.zone }),
    tables: inOrder(base.tables).map((table) => ({
      id: table.id,
      name: table.name,
      records: Object.keys(table.records).length,
      /** Its records and synced fields change only there. Fields of its own can be changed here. */
      ...(table.source === undefined ? {} : { filledFrom: { ...table.source, keeps: table.source.keeps === true } }),
      fields: fieldsOf(table).map((field) => describeField(base, table, field)),
      views: inOrder(table.views).map(
        ({ id, name, kind, filter, sorts, hidden, group, start, end, cover, owner, ...settings }) => ({
          id,
          name,
          kind,
          ...describeFilter(base, table, filter),
          ...(sorts.length === 0
            ? {}
            : { sorts: sorts.map(({ field, down }) => ({ field: nameIn(table, field), down })) }),
          ...(hidden.length === 0 ? {} : { hidden: hidden.flatMap((one) => nameIn(table, one) ?? []) }),
          ...(group === undefined || kind === 'grid' ? {} : { group: nameIn(table, group) }),
          ...(start === undefined ? {} : { start: nameIn(table, start) }),
          ...(end === undefined ? {} : { end: nameIn(table, end) }),
          ...(cover === undefined ? {} : { cover: nameIn(table, cover) }),
          ...describeSettings(base, table, { ...settings, kind, group }),
          ...describeExtras(base, table, { ...settings, start, end }),
          ...(settings.chart === undefined ? {} : { chart: describeChart(table, settings.chart) }),
          ...(owner === undefined ? {} : { personalViewOf: authorName(base, owner) }),
        }),
      ),
      ...describeTemplates(base, table),
      ...describeAccess(table),
      ...describeBaselines(table),
    })),
    forms: inOrder(base.forms).map(({ id, name, table, order: _order, questions, ...rest }) => ({
      id,
      name,
      table: base.tables[table]?.name,
      ...rest,
      questions: questions.map((item) =>
        isSection(item)
          ? { ...item, ...describeWhen(base, base.tables[table], item.when) }
          : describeQuestion(base, base.tables[table], item),
      ),
    })),
    ...(base.app === undefined ? {} : { app: base.app }),
    /** The pages: dashboards, and app pages with reviews, buttons and forms. */
    dashboards: inOrder(base.dashboards).map((page) => describePage(base, page)),
    workflows: inOrder(base.workflows).map((workflow) => {
      const { id, name, on, when, filter, fields, schedule, steps } = workflow,
        table = base.tables[workflow.table]
      return {
        id,
        name,
        on,
        table: table?.name,
        when,
        ...describeFilter(base, table, filter),
        ...(fields === undefined ? {} : { fields: fields.map((one) => nameIn(table, one) ?? one) }),
        ...(schedule === undefined ? {} : { schedule }),
        steps: describeSteps(base, scopeOf(base, workflow), steps),
      }
    }),
  }
}

export interface Ask {
  readonly table: string
  readonly view?: string | undefined
  readonly filter?: Parameters<typeof filterIn>[2] | undefined
  readonly sorts?: readonly { readonly field: string; readonly down: boolean }[] | undefined
  readonly search?: string | undefined
  readonly ids?: readonly string[] | undefined
}
/** Records of a table as a query finds them. A view brings its own filter and order. */
export function findRecords(base: Base, { table: tableName, view: viewName, filter, sorts, search, ids }: Ask) {
  const table = find('table', base.tables, tableName)
  if (isRefusal(table)) return table
  const view = viewName === undefined ? undefined : find('view', table.views, viewName)
  if (isRefusal(view)) return view
  const rules = filter === undefined ? undefined : filterIn(base, table, filter),
    order: readonly Sort[] | Refusal = sorts === undefined ? (view?.sorts ?? []) : sortsIn(table, sorts)
  if (isRefusal(rules)) return rules
  if (isRefusal(order)) return order
  const wanted = ids === undefined ? undefined : new Set(ids),
    inView =
      view?.filter === undefined ? undefined : new Set(query(base, table, { filter: view.filter }).map(({ id }) => id))
  const rows = query(base, table, { filter: rules, sorts: order, search }).filter(
    ({ id }) => wanted?.has(id) !== false && inView?.has(id) !== false,
  )
  return { table, view, rows }
}
export function describeRecords(
  base: Base,
  ask: Ask & { readonly fields?: readonly string[] | undefined },
  after: number,
  limit: number,
) {
  const found = findRecords(base, ask)
  if (isRefusal(found)) return found
  const { table, view, rows } = found
  let fields = (view === undefined ? fieldsOf(table) : fieldsIn(table, view)).filter(
    ({ id }) => view?.hidden.includes(id) !== true,
  )
  if (ask.fields !== undefined) {
    const named: Field[] = []
    for (const name of ask.fields) {
      const field = find('field', table.fields, name)
      if (isRefusal(field)) return field
      named.push(field)
    }
    fields = named
  }
  const plan = view === undefined ? undefined : baselineIn(table, view)
  const records = rows.slice(after, after + limit).map(({ id }) => ({
    id,
    ...(plan === undefined ? {} : { slipped: slippedIn(base, table, plan, id) }),
    values: Object.fromEntries(
      fields.flatMap((field) => {
        const value = readable(base, table, id, field)
        return value === null ? [] : [[field.name, value]]
      }),
    ),
    comments: threadsOf(base, table.id, id).filter(({ done }) => !done).length || undefined,
  }))
  return { records, count: rows.length, ...(after + limit < rows.length ? { next: after + limit } : {}) }
}
export function summary(
  base: Base,
  ask: Ask & { readonly by?: string | undefined; readonly measure?: Partial<Measure> | undefined },
) {
  const found = findRecords(base, ask)
  if (isRefusal(found)) return found
  const { table, rows } = found,
    by = ask.by === undefined ? undefined : find('field', table.fields, ask.by),
    of = ask.measure?.field === undefined ? undefined : find('field', table.fields, ask.measure.field)
  if (isRefusal(by)) return by
  if (isRefusal(of)) return of
  const measure: Measure = { how: ask.measure?.how ?? 'count', ...(of === undefined ? {} : { field: of.id }) }
  return {
    records: rows.length,
    value: measured(base, table, rows, measure) ?? null,
    ...(by === undefined
      ? {}
      : {
          groups: groups(base, table, rows, by).map((group) => ({
            [by.name]: group.name === '' ? null : group.name,
            records: group.rows.length,
            value: measured(base, table, group.rows, measure) ?? null,
          })),
        }),
  }
}
