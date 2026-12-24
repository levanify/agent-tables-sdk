import { linked, nameOf } from './cells.ts'
import { rowsOf } from './charts.ts'
import { daysOf, readWhen } from './days.ts'
import { rulesIn } from './filters.ts'
import {
  type Base,
  type ButtonWidget,
  type ChartWidget,
  type Dashboard,
  type Field,
  type FieldOf,
  fieldsOf,
  inOrder,
  isWorkedOut,
  type ReviewWidget,
  type Row,
  type Table,
  type Value,
  type ViewChart,
  type Widget,
  type Workflow,
} from './model.ts'
import { atLeast, isRefusal, type Role } from './refusal.ts'
import type { Json } from './tree.ts'
import { valueIn } from './values.ts'

/** The pages for somebody with this role, in the order of the base. */
export const pagesFor = (base: Base, role: Role): readonly Dashboard[] =>
  inOrder(base.dashboards).filter((page) => page.role === undefined || atLeast(role, page.role))
export interface PageGroup {
  readonly name: string | undefined
  readonly pages: readonly Dashboard[]
}
/** Pages under the names of their groups. A group stands where its first page does. */
export function groupedPages(pages: readonly Dashboard[]): readonly PageGroup[] {
  const names = [...new Set(pages.map(({ group }) => group))]
  return names.map((name) => ({ name, pages: pages.filter(({ group }) => group === name) }))
}
/** Whether somebody with this role sees the pages when they open the base, and not its tables. */
export const opensAsApp = (base: Base, role: Role): boolean =>
  base.app?.opens === true && !atLeast(role, 'editor') && pagesFor(base, role).length > 0

/** What can be typed into by hand in a page. Files go to the server one by one, so they are added in the record. */
export const canFill = (field: Field): boolean => !isWorkedOut(field) && field.kind !== 'files'
/** The first link that leads from one table to another. */
export const linkBetween = (from: Table, to: string): FieldOf<'link'> | undefined =>
  fieldsOf(from).find((field): field is FieldOf<'link'> => field.kind === 'link' && field.table === to)

/** Whether a workflow has anything to do with the record that it is run on. */
export function needsRecord({ filter, steps }: Pick<Workflow, 'filter' | 'steps'>): boolean {
  const about = (value: Json): boolean => {
    if (typeof value === 'string') return /\{(record|f_\w+)\}/.test(value)
    if (Array.isArray(value)) return value.some(about)
    if (typeof value !== 'object' || value === null) return false
    const one = value as Readonly<Record<string, Json>>,
      isOwn = one.of === undefined
    return (
      (isOwn &&
        (one.kind === 'set' ||
          one.kind === 'change' ||
          one.kind === 'delete' ||
          one.kind === 'comment' ||
          (one.kind === 'if' && one.filter !== undefined) ||
          one.record === true ||
          typeof one.from === 'string')) ||
      Object.values(one).some(about)
    )
  }
  return rulesIn(filter).length > 0 || about(steps as unknown as Json)
}

/** The review that a widget follows. */
export function reviewFor({ widgets }: Pick<Dashboard, 'widgets'>, widget: Widget): ReviewWidget | undefined {
  const id = 'follows' in widget ? widget.follows?.widget : undefined
  return widgets.find((one): one is ReviewWidget => one.kind === 'review' && one.id === id)
}
/** Which records a widget keeps to: the one chosen, or those with a link to it. None if nothing is chosen. */
export interface Only {
  readonly link: string | undefined
  readonly record: string | undefined
}
export function onlyFor(base: Base, table: Table, rows: readonly Row[], only: Only | undefined): readonly Row[] {
  if (only === undefined) return rows
  const { link, record } = only
  if (record === undefined) return []
  if (link === undefined) return rows.filter(({ id }) => id === record)
  const field = table.fields[link]
  return field?.kind === 'link' ? rows.filter((row) => linked(base, field, row).includes(record)) : []
}

/** What somebody chose in a review. */
export interface Choice {
  readonly record: string
  /** Where it stood, so that the one after it can take its place. */
  readonly at: number
  /** Whether the next record comes up once this one leaves the list, as after Approve. */
  readonly moves?: boolean
}
export interface Reviewed {
  readonly rows: readonly Row[]
  readonly row: Row | undefined
}
/**
 * The records of each review on a page, and the one it shows. A record that somebody is working on stays, also
 * when it no longer passes the filter. One that is gone gives way to the one after it.
 */
export function reviewed(
  base: Base,
  page: Dashboard,
  choices: Readonly<Record<string, Choice>>,
): ReadonlyMap<string, Reviewed> {
  const done = new Map<string, Reviewed>()
  const look = (widget: ReviewWidget, above: readonly string[]): Reviewed => {
    const known = done.get(widget.id),
      table = base.tables[widget.table]
    if (known !== undefined) return known
    if (table === undefined || above.includes(widget.id)) return { rows: [], row: undefined }
    const review = reviewFor(page, widget),
      only =
        widget.follows === undefined
          ? undefined
          : {
              link: widget.follows.link,
              record: review === undefined ? undefined : look(review, [...above, widget.id]).row?.id,
            }
    const rows = onlyFor(base, table, rowsOf(base, table, widget, page.filters), only),
      choice = choices[widget.id],
      chosen = choice === undefined ? undefined : table.records[choice.record],
      isHere = chosen !== undefined && rows.includes(chosen),
      // Following another record means looking at something else.
      stays = isHere || (chosen !== undefined && choice?.moves !== true && only === undefined)
    const after = choice === undefined || (chosen !== undefined && choice.moves !== true) ? 0 : choice.at,
      seen = { rows, row: stays ? chosen : rows[Math.min(after, rows.length - 1)] }
    done.set(widget.id, seen)
    return seen
  }
  for (const widget of page.widgets) if (widget.kind === 'review') look(widget, [])
  return done
}

/**
 * Values of a page as they can be written now. "today" and "me" are filled in, nothing is a blank, and what
 * was deleted since is left out.
 */
export function writable(
  base: Base,
  table: Table,
  values: Readonly<Record<string, Value>>,
  me: string,
): Readonly<Record<string, Json>> {
  return Object.fromEntries(
    Object.entries(values).flatMap(([id, value]): (readonly [string, Json])[] => {
      const field = table.fields[id]
      if (field === undefined || isWorkedOut(field)) return []
      if (value === '' || value === false) return [[id, null]]
      const now =
        field.kind === 'person' && Array.isArray(value)
          ? value.map((one) => (one === 'me' ? me : one))
          : field.kind === 'date' && readWhen(value) !== undefined
            ? (daysOf(value, base.zone)?.from ?? null)
            : (value as Json)
      const fits = valueIn(base, field, now)
      return isRefusal(fits) || fits === null ? [] : [[id, fits as Json]]
    }),
  )
}

/** What a chart needs and no longer has. */
export function lostInChart(table: Table, chart: ChartWidget | ViewChart): string | undefined {
  const { kind, by, split, x, y, measure, line, compare } = chart,
    isPlain = kind === 'number' || kind === 'gauge' || kind === 'list' || kind === 'scatter'
  const needs = [
    ...(isPlain ? [] : [by]),
    ...(kind === 'scatter' ? [x, y] : []),
    ...(kind === 'sankey' || kind === 'heatmap' ? [split] : []),
    ...[measure, ...(line === undefined ? [] : [line])].flatMap(({ how, field }) =>
      kind === 'list' || kind === 'scatter' || how === 'count' ? [] : [field],
    ),
    ...(compare === undefined ? [] : [compare.field]),
  ]
  return needs.some((id) => id === undefined || table.fields[id] === undefined)
    ? 'A field this needs is gone.'
    : undefined
}
function lostInButton(base: Base, { does, follows }: ButtonWidget): string | undefined {
  switch (does.kind) {
    case 'run': {
      const workflow = base.workflows[does.workflow]
      if (workflow === undefined) return 'The workflow this ran is gone.'
      if (workflow.when !== 'pressed') return `The workflow "${workflow.name}" is no longer run by hand.`
      return follows === undefined && needsRecord(workflow)
        ? `The workflow "${workflow.name}" works on a record now, and this button has none.`
        : undefined
    }
    case 'page':
      return base.dashboards[does.page] === undefined ? 'The page this opened is gone.' : undefined
    case 'add':
      return base.tables[does.table] === undefined ? 'The table this added to is gone.' : undefined
    case 'open':
      return undefined
  }
}
function lostItself(base: Base, widget: Widget): string | undefined {
  if (widget.kind === 'text' || widget.kind === 'header') return undefined
  if (widget.kind === 'button') return lostInButton(base, widget)
  const table = base.tables[widget.table]
  if (table === undefined)
    return widget.kind === 'form' ? 'The table this added to is gone.' : 'The table this showed is gone.'
  if (widget.kind !== 'review' && widget.kind !== 'form') return lostInChart(table, widget)
  return widget.fields.length > 0 && widget.fields.every(({ field }) => table.fields[field] === undefined)
    ? 'All the fields this showed are gone.'
    : undefined
}
/** Why a part of a page cannot do what it is for. Whatever was deleted, the rest of the page works. */
export function lostIn(base: Base, page: Pick<Dashboard, 'widgets'>, widget: Widget): string | undefined {
  const own = lostItself(base, widget),
    follows = 'follows' in widget ? widget.follows : undefined
  if (own !== undefined || follows === undefined) return own
  if (reviewFor(page, widget) === undefined) return 'The records this follows are no longer on the page.'
  return follows.link !== undefined && base.tables[tableOf(widget)]?.fields[follows.link]?.kind !== 'link'
    ? 'The link to the records this follows is gone.'
    : undefined
}
/** The table that a widget shows or adds to. */
export const tableOf = (widget: Widget): string =>
  'table' in widget ? widget.table : widget.kind === 'button' && widget.does.kind === 'add' ? widget.does.table : ''
/** How messages call a widget. */
export const widgetName = (base: Base, widget: Widget): string => {
  if (widget.title !== '') return `"${widget.title}"`
  const table = 'table' in widget ? base.tables[widget.table]?.name : undefined
  return table === undefined ? `A ${widget.kind}` : `The ${widget.kind} of ${table}`
}
/** What the widgets of a page have lost, for whoever builds it. */
export const problemsOf = (base: Base, page: Dashboard): readonly string[] =>
  page.widgets.flatMap((widget) => {
    const lost = lostIn(base, page, widget)
    return lost === undefined ? [] : [`${widgetName(base, widget)}: ${lost}`]
  })
/** The name of the record that a review shows, for what follows it. */
export const reviewedName = (base: Base, review: ReviewWidget, seen: Reviewed | undefined): string | undefined => {
  const table = base.tables[review.table]
  return table === undefined || seen?.row === undefined ? undefined : nameOf(base, table, seen.row.id)
}
