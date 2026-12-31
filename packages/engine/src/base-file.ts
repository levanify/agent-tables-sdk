import { explain } from '@agent-kit/product/effect/schema'
import { Result, Schema } from 'effect'
import { mostRecords } from './edits/records.ts'
import { allSteps } from './mixed.ts'
import {
  type Base,
  base as baseShape,
  type Field,
  type Filter,
  isWorkedOut,
  type Kind,
  name,
  type PlainStep,
  type Rule,
  type Step,
  type Table,
  type Template,
  takesFrom,
  type Value,
  type View,
  type Widget,
  type Written,
} from './model.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import { isZone } from './schedule.ts'
import { loosely } from './schema.ts'
import { withoutMark, withoutSource } from './synced.ts'
import { valueIn } from './values.ts'

const file = Schema.Struct({
  kind: Schema.Literal('agent-tables-base'),
  version: Schema.Literal(1),
  title: name,
  base: baseShape,
})
export type BaseFile = typeof file.Type
const readFile = loosely(file)

const mostInBase = 100_000,
  mostTables = 100
/**
 * Whether the values of a kind may leave the base in a file. A kind whose values name a person, or something
 * that is kept on this server, may not. A new kind has to be decided here.
 */
const mayLeave: Readonly<Record<Kind, boolean>> = {
  text: true,
  long: true,
  number: true,
  choice: true,
  choices: true,
  date: true,
  checkbox: true,
  rating: true,
  email: true,
  url: true,
  phone: true,
  link: true,
  rollup: true,
  formula: true,
  counter: true,
  madeAt: true,
  madeBy: false,
  files: false,
  person: false,
  changedAt: true,
  changedBy: false,
  lookup: true,
  duration: true,
  barcode: true,
  button: true,
  location: true,
  signature: false,
  match: true,
}
const map = <From, To>(items: Readonly<Record<string, From>>, turn: (item: From) => To): Record<string, To> =>
  Object.fromEntries(Object.entries(items).map(([id, item]) => [id, turn(item)]))

type Values = Readonly<Record<string, Value>>
const leaves = (table: Table | undefined, id: string): boolean => {
  const field = table?.fields[id]
  return field === undefined || mayLeave[field.kind]
}
const bareRule =
  (table: Table | undefined) =>
  (rule: Rule): Rule =>
    leaves(table, rule.field) ? rule : { field: rule.field, test: rule.test }
const bareFilter = (table: Table | undefined, filter: Filter): Filter => ({
  ...filter,
  rules: filter.rules.map(bareRule(table)),
  ...(filter.groups === undefined ? {} : { groups: filter.groups.map((group) => bareFilter(table, group)) }),
})
const withBare = <Item extends { readonly filter?: Filter | undefined }>(table: Table | undefined, item: Item): Item =>
  item.filter === undefined ? item : { ...item, filter: bareFilter(table, item.filter) }
const bareValues = (table: Table | undefined, values: Values): Values =>
  Object.fromEntries(
    Object.entries(values).filter(([id]) => {
      const field = table?.fields[id]
      return field !== undefined && !isWorkedOut(field) && mayLeave[field.kind]
    }),
  )
function bareField(base: Base, field: Field): Field {
  if (field.kind === 'person') {
    const { default: _who, ...rest } = field
    return rest
  }
  // As with workflows, nothing runs by itself in a base that just came in.
  if ('ai' in field && field.ai !== undefined) return { ...field, ai: { ...field.ai, when: 'hand' } }
  if (field.kind === 'link') return withBare(base.tables[field.table], field)
  if (!takesFrom(field)) return field
  if (field.kind === 'match') return withBare(base.tables[field.table], field)
  const link = Object.values(base.tables).flatMap(({ fields }) => fields[field.link] ?? [])[0]
  return withBare(link?.kind === 'link' ? base.tables[link.table] : undefined, field)
}
/** Personal views stay behind, unless there is nothing else. */
function sharedViews(views: Table['views']): Table['views'] {
  const shared = Object.entries(views).filter(([, { owner }]) => owner === undefined)
  return Object.fromEntries(
    shared.length > 0 ? shared : Object.entries(views).map(([id, { owner: _owner, ...view }]) => [id, view]),
  )
}
function bareView(table: Table, view: View): View {
  const { colorBy } = view,
    bare = withBare(table, view)
  return colorBy === undefined || 'field' in colorBy
    ? bare
    : { ...bare, colorBy: { conditions: colorBy.conditions.map((one) => withBare(table, one)) } }
}
/** Field IDs are never the same in two tables, so what a step writes is looked up in all of them. */
function bareWrites<Writes extends Readonly<Record<string, Written>>>(base: Base, values: Writes): Writes {
  const holder = (id: string) => Object.values(base.tables).find(({ fields }) => fields[id] !== undefined)
  return Object.fromEntries(
    Object.entries(values).filter(([id, written]) => !('value' in written) || leaves(holder(id), id)),
  ) as Writes
}
/**
 * An address can be a key by itself, as with the web hooks of chat programs, so only its host is kept. Headers
 * and the body can have keys in them too.
 */
function barePlain(base: Base, step: PlainStep): PlainStep {
  // Whom it goes to is not said, only which fields say it.
  if (step.kind === 'email') return { ...step, to: (step.to.match(/\{[^{}\n]+\}/g) ?? []).join(', ') }
  if (step.kind === 'send') {
    const { headers: _headers, body: _body, ...rest } = step
    return { ...rest, url: `${new URL(step.url).origin}/` }
  }
  if (step.kind === 'find')
    return {
      ...withBare(base.tables[step.table], step),
      ...(step.equals === undefined ? {} : { equals: bareWrites(base, step.equals) }),
    }
  return 'values' in step ? { ...step, values: bareWrites(base, step.values) } : step
}
function bareStep(base: Base, trigger: Table | undefined, step: Step, tables: ReadonlyMap<string, Table>): Step {
  const inside = (one: Step) => bareStep(base, trigger, one, tables)
  if (step.kind === 'if')
    return {
      ...withBare(step.of === undefined ? trigger : tables.get(step.of), step),
      yes: step.yes.map(inside),
      no: step.no.map(inside),
    }
  return step.kind === 'repeat' ? { ...step, steps: step.steps.map(inside) } : barePlain(base, step)
}

function bareWidget(base: Base, widget: Widget): Widget {
  if (widget.kind === 'text' || widget.kind === 'header') return widget
  if (widget.kind === 'button') {
    const { does } = widget
    return does.kind === 'add'
      ? { ...widget, does: { ...does, values: bareValues(base.tables[does.table], does.values) } }
      : widget
  }
  const table = base.tables[widget.table]
  if (widget.kind === 'form')
    return widget.values === undefined ? widget : { ...widget, values: bareValues(table, widget.values) }
  if (widget.kind === 'review' && widget.buttons !== undefined)
    return withBare(table, {
      ...widget,
      buttons: widget.buttons.map((one) => ({ ...one, values: bareValues(table, one.values) })),
    })
  return withBare(table, widget)
}

/**
 * A base without people and what only they should know: no comments, no names of who made a record, no files,
 * no secrets of workflows, and no values of fields that were deleted. Forms are closed and workflows are off.
 */
function bare({ people: _people, ...base }: Base): Base {
  return {
    ...base,
    comments: {},
    tables: map(base.tables, (table) => ({
      ...withoutSource(table),
      fields: map(table.fields, (field) => bareField(base, withoutMark(field))),
      views: map(sharedViews(table.views), (view) => bareView(table, view)),
      records: map(table.records, ({ changed, stamps, maker: _maker, ...row }) => ({
        ...row,
        by: '',
        values: bareValues(table, row.values),
        ...(changed === undefined ? {} : { changed: { ...changed, by: '' } }),
        ...(stamps === undefined ? {} : { stamps: map(stamps, (stamp) => ({ ...stamp, by: '' })) }),
      })),
      ...(table.templates === undefined
        ? {}
        : {
            templates: map(table.templates, (template) => ({
              ...template,
              values: bareValues(table, template.values),
              linked: template.linked.map((one) => {
                const link = table.fields[one.field]
                return {
                  ...one,
                  values: bareValues(link?.kind === 'link' ? base.tables[link.table] : undefined, one.values),
                }
              }),
            })),
          }),
    })),
    forms: map(base.forms, (form) => ({
      ...form,
      open: false,
      questions: form.questions.map((question) => {
        if (!('when' in question) || question.when === undefined) return question
        const table = base.tables[form.table],
          { when } = question
        return { ...question, when: 'rules' in when ? bareFilter(table, when) : bareRule(table)(when) }
      }),
    })),
    dashboards: map(base.dashboards, (dashboard) => ({
      ...dashboard,
      widgets: dashboard.widgets.map((widget) => bareWidget(base, widget)),
      ...(dashboard.filters === undefined
        ? {}
        : {
            filters: dashboard.filters.map((one) => ({
              ...one,
              filter: bareFilter(base.tables[one.table], one.filter),
            })),
          }),
    })),
    workflows: map(base.workflows, (workflow) => {
      const table = base.tables[workflow.table],
        tables = new Map(
          allSteps(workflow.steps).flatMap((step) => {
            const found = step.kind === 'find' || step.kind === 'add' ? base.tables[step.table] : undefined
            return step.id === undefined || found === undefined ? [] : [[step.id, found] as const]
          }),
        )
      return {
        ...withBare(table, workflow),
        on: false,
        steps: workflow.steps.map((step) => bareStep(base, table, step, tables)),
      }
    }),
  }
}
export const fileOfBase = (title: string, base: Base): BaseFile => ({
  kind: 'agent-tables-base',
  version: 1,
  title: title.trim().slice(0, 200) || 'Base',
  base: bare(base),
})

/** Reads such a file. Whatever is in it is checked as if a stranger wrote it, for anybody can. */
export function baseFromFile(input: unknown, by: string): { readonly title: string; readonly base: Base } | Refusal {
  const read = readFile(input)
  if (Result.isFailure(read)) {
    const [issue] = explain(read.failure)
    return refuse('invalid', `This is not a base: ${issue?.path.join('/') || 'the file'}: ${issue?.message ?? ''}`)
  }
  const { title, base } = read.success,
    problem = wrongIn(base)
  if (problem !== undefined) return refuse('invalid', `This file does not fit together: ${problem}`)
  const count = Object.values(base.tables).reduce((sum, { records }) => sum + Object.keys(records).length, 0)
  if (count > mostInBase) return refuse('too_large', `A base holds at most ${mostInBase} records`)
  const clean = bare(base),
    tables: Record<string, Table> = {}
  for (const table of Object.values(clean.tables)) {
    const keep = (values: Values, holder: Table | undefined, where: string): Values | Refusal => {
      const kept: Record<string, Value> = {}
      for (const [id, value] of Object.entries(values)) {
        const field = holder?.fields[id]
        if (field === undefined) continue
        const fits = checked(clean, field, value)
        if (isRefusal(fits)) return refuse('invalid', `${where}: ${fits.message}`)
        if (fits !== null) kept[id] = fits
      }
      return kept
    }
    const fields: Record<string, Field> = {},
      records: Record<string, Table['records'][string]> = {},
      templates: Record<string, Template> = {}
    for (const field of Object.values(table.fields)) {
      const start = 'default' in field ? field.default : undefined,
        // Words like "today" stand for a value that is worked out when a record is made.
        fits = start === undefined || field.kind === 'date' ? start : checked(clean, field, start)
      if (isRefusal(fits)) return refuse('invalid', `${field.name} of ${table.name}: ${fits.message}`)
      fields[field.id] = field
    }
    for (const row of Object.values(table.records)) {
      const values = keep(row.values, table, `Record ${row.id} of ${table.name}`)
      if (isRefusal(values)) return values
      records[row.id] = { ...row, by, values }
    }
    for (const template of Object.values(table.templates ?? {})) {
      const where = `The template ${template.name} of ${table.name}`,
        values = keep(template.values, table, where)
      if (isRefusal(values)) return values
      const linked: Template['linked'][number][] = []
      for (const one of template.linked) {
        const link = table.fields[one.field],
          inside = keep(one.values, link?.kind === 'link' ? clean.tables[link.table] : undefined, where)
        if (isRefusal(inside)) return inside
        linked.push({ ...one, values: inside })
      }
      templates[template.id] = { ...template, values, linked }
    }
    tables[table.id] = { ...table, fields, records, ...(table.templates === undefined ? {} : { templates }) }
  }
  return { title, base: { ...clean, tables } }
}
/** The value as the field takes it from anybody. This is what keeps out addresses that a browser must not open. */
function checked(base: Base, field: Field, value: Value): Value | null | Refusal {
  if (!Array.isArray(value) && field.kind !== 'choice') return valueIn(base, field, value as string)
  // What was linked or chosen may have been deleted. The base shows it as blank, and so does this.
  const ids = (Array.isArray(value) ? value : [value]) as readonly string[]
  if (field.kind === 'link') {
    const there = base.tables[field.table]?.records ?? {}
    return field.holds ? ids.filter((id) => Object.hasOwn(there, id)) : null
  }
  if (field.kind === 'choice' || field.kind === 'choices') {
    const there = ids.filter((id) => field.options.some((option) => option.id === id))
    return field.kind === 'choice' ? (there[0] ?? null) : there
  }
  return valueIn(base, field, [...ids])
}
/** What the shape alone does not say: IDs that match their places, and parts that point at each other. */
function wrongIn(base: Base): string | undefined {
  const { zone, people: _people, app: _app, ...parts } = base
  if (zone !== undefined && !isZone(zone)) return `there is no time zone ${zone}`
  for (const [what, items] of Object.entries(parts))
    for (const [id, item] of Object.entries(items as Base['tables'])) if (item.id !== id) return `${what}/${id}`
  if (Object.keys(base.tables).length > mostTables) return `more than ${mostTables} tables`
  for (const table of Object.values(base.tables)) {
    for (const part of ['fields', 'records', 'views'] as const)
      for (const [id, item] of Object.entries(table[part])) if (item.id !== id) return `${table.name}/${part}/${id}`
    if (Object.keys(table.fields).length === 0) return `${table.name} has no fields`
    if (Object.keys(table.views).length === 0) return `${table.name} has no views`
    if (Object.keys(table.records).length > mostRecords) return `${table.name} has more than ${mostRecords} records`
    for (const field of Object.values(table.fields)) {
      if (field.kind !== 'link') continue
      const back = base.tables[field.table]?.fields[field.mirror]
      if (
        back?.kind !== 'link' ||
        back.table !== table.id ||
        back.mirror !== field.id ||
        back.holds === field.holds ||
        back === field
      )
        return `the link ${field.name} of ${table.name} has no other end`
    }
  }
  for (const part of [...Object.values(base.forms), ...Object.values(base.workflows)])
    if (base.tables[part.table] === undefined) return `${part.name} belongs to no table`
  return undefined
}
