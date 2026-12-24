import { filterIn, sortsIn } from './edits/screens.ts'
import { formulaShown } from './edits/tables.ts'
import {
  type Base,
  type Field,
  type Filter,
  fieldsOf,
  inOrder,
  type Measure,
  type Rule,
  type Sort,
  type Table,
  type Written,
} from './model.ts'
import { groups, measured, query } from './query.ts'
import { isRefusal, type Refusal } from './refusal.ts'
import { find, readable } from './values.ts'

const nameIn = (table: Table | undefined, field: string | undefined): string | undefined =>
  field === undefined ? undefined : table?.fields[field]?.name
function describeField(base: Base, table: Table, field: Field) {
  const { id, name, kind } = field
  switch (field.kind) {
    case 'choice':
    case 'choices':
      return { id, name, kind, options: field.options.map((option) => option.name) }
    case 'number':
      return { id, name, kind, format: field.format, decimals: field.decimals }
    case 'date':
      return { id, name, kind, time: field.time }
    case 'link':
      return { id, name, kind, table: base.tables[field.table]?.name }
    case 'rollup': {
      const link = table.fields[field.link],
        target = link?.kind === 'link' ? base.tables[link.table] : undefined
      return { id, name, kind, link: link?.name, field: nameIn(target, field.field), how: field.how }
    }
    case 'formula':
      return { id, name, kind, formula: formulaShown(table, field) }
    default:
      return { id, name, kind }
  }
}
function describeRule(table: Table | undefined, { field: id, test, value }: Rule) {
  const field = table?.fields[id],
    shown =
      field?.kind === 'choice' || field?.kind === 'choices'
        ? (Array.isArray(value) ? value : [value]).map(
            (one) => field.options.find((option) => option.id === one)?.name ?? one,
          )
        : undefined
  const said = shown === undefined || test === 'contains' ? value : Array.isArray(value) ? shown : shown[0]
  return { field: field === undefined ? id : field.name, test, ...(said === undefined ? {} : { value: said }) }
}
const describeFilter = (table: Table | undefined, filter: Filter | undefined) =>
  filter === undefined
    ? {}
    : { filter: { match: filter.match, rules: filter.rules.map((rule) => describeRule(table, rule)) } }
const describeWritten = (
  table: Table | undefined,
  values: Readonly<Record<string, Written>>,
  target: Table | undefined,
) =>
  Object.fromEntries(
    Object.entries(values).map(([id, written]) => [
      nameIn(target, id) ?? id,
      'from' in written
        ? { from: nameIn(table, written.from) ?? written.from }
        : 'record' in written
          ? written
          : (describeRule(target, { field: id, test: 'is', value: written.value }).value ?? null),
    ]),
  )

/** Everything about a base but its records, in names an agent can write back. */
export function describeBase(base: Base) {
  return {
    tables: inOrder(base.tables).map((table) => ({
      id: table.id,
      name: table.name,
      records: Object.keys(table.records).length,
      fields: fieldsOf(table).map((field) => describeField(base, table, field)),
      views: inOrder(table.views).map(({ id, name, kind, filter, sorts, hidden, group, start, end }) => ({
        id,
        name,
        kind,
        ...describeFilter(table, filter),
        ...(sorts.length === 0
          ? {}
          : { sorts: sorts.map(({ field, down }) => ({ field: nameIn(table, field), down })) }),
        ...(hidden.length === 0 ? {} : { hidden: hidden.flatMap((one) => nameIn(table, one) ?? []) }),
        ...(group === undefined ? {} : { group: nameIn(table, group) }),
        ...(start === undefined ? {} : { start: nameIn(table, start) }),
        ...(end === undefined ? {} : { end: nameIn(table, end) }),
      })),
    })),
    forms: inOrder(base.forms).map(({ id, name, table, open, questions }) => ({
      id,
      name,
      table: base.tables[table]?.name,
      open,
      questions: questions.map(({ field, label, required, when }) => ({
        field: nameIn(base.tables[table], field),
        ...(label === undefined ? {} : { label }),
        required,
        ...(when === undefined ? {} : { when: describeRule(base.tables[table], when) }),
      })),
    })),
    dashboards: inOrder(base.dashboards).map(({ id, name, widgets }) => ({
      id,
      name,
      widgets: widgets.map(({ table: tableId, by, measure, filter, ...rest }) => {
        const table = base.tables[tableId]
        return {
          ...rest,
          table: table?.name,
          ...describeFilter(table, filter),
          ...(by === undefined ? {} : { by: nameIn(table, by) }),
          measure: {
            how: measure.how,
            ...(measure.field === undefined ? {} : { field: nameIn(table, measure.field) }),
          },
        }
      }),
    })),
    workflows: inOrder(base.workflows).map(({ id, name, on, table: tableId, when, filter, steps }) => {
      const table = base.tables[tableId]
      return {
        id,
        name,
        on,
        table: table?.name,
        when,
        ...describeFilter(table, filter),
        steps: steps.map((step) => {
          if (step.kind === 'send') return step
          const target = step.kind === 'set' ? table : base.tables[step.table]
          return {
            kind: step.kind,
            ...(step.kind === 'set' ? {} : { table: target?.name }),
            values: describeWritten(table, step.values, target),
          }
        }),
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
  let fields = fieldsOf(table).filter(({ id }) => view?.hidden.includes(id) !== true)
  if (ask.fields !== undefined) {
    const named: Field[] = []
    for (const name of ask.fields) {
      const field = find('field', table.fields, name)
      if (isRefusal(field)) return field
      named.push(field)
    }
    fields = named
  }
  const records = rows.slice(after, after + limit).map(({ id }) => ({
    id,
    values: Object.fromEntries(
      fields.flatMap((field) => {
        const value = readable(base, table, id, field)
        return value === null ? [] : [[field.name, value]]
      }),
    ),
    comments: Object.values(base.comments).filter((one) => one.record === id && !one.done).length || undefined,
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
    value: measured(base, table, rows, measure),
    ...(by === undefined
      ? {}
      : {
          groups: groups(base, table, rows, by).map((group) => ({
            [by.name]: group.name === '' ? null : group.name,
            records: group.rows.length,
            value: measured(base, table, group.rows, measure),
          })),
        }),
  }
}
