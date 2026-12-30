import { isLimited } from './access.ts'
import { flatView } from './flat-view.ts'
import { type OpenForm, openForm } from './forms.ts'
import { type Base, type Field, type Filter, type Form, isWorkedOut, recordsOf, type Table } from './model.ts'
import { isRefusal, type Role } from './refusal.ts'
import { type Json, same } from './tree.ts'

/** A view that has a public link. The link works while the person behind it sees all of the base. */
export interface LinkedView {
  readonly table: string
  readonly view: string
  readonly role: Role
}

/**
 * Whether strangers see more of a base after a change: through an open form or through a view with a link. New records
 * and values are no more, as such a view is there to show them. More is another column, form, question or option, a
 * filter that lets others pass, and a column that is worked out from something else.
 */
export function showsMore(before: Base, after: Base, links: readonly LinkedView[]): boolean {
  if (sameButRecords(before, after)) return false
  const isRedefined = links.length > 0 && redefines(before, after)
  return (
    Object.values(after.forms).some((form) => formShowsMore(before, after, form)) ||
    links.some((link) => viewShowsMore(before, after, link, isRedefined))
  )
}

/** A change leaves every part that it does not touch as it is, so most of them are told apart without a look inside. */
function sameButRecords(before: Base, after: Base): boolean {
  const { tables: old, comments: _old, ...was } = before,
    { tables, comments: _comments, ...is } = after
  const bare = ({ records: _records, ...table }: Table) => Object.values(table)
  const equal = (a: readonly unknown[], b: readonly unknown[]) =>
    a.length === b.length && a.every((part, at) => part === b[at])
  return (
    equal(Object.values(was), Object.values(is)) &&
    equal(Object.keys(old), Object.keys(tables)) &&
    Object.values(tables).every((table) => {
      const one = old[table.id]
      return one === table || (one !== undefined && equal(bare(one), bare(table)))
    })
  )
}
const alike = (a: unknown, b: unknown): boolean => same((a ?? null) as Json, (b ?? null) as Json)
const isLater = (was: number | undefined, is: number | undefined): boolean =>
  was !== undefined && (is === undefined || is > was)
const timeOf = (text: string | undefined): number | undefined => (text === undefined ? undefined : Date.parse(text))

function formShowsMore(before: Base, after: Base, form: Form): boolean {
  if (!form.open) return false
  const old = before.forms[form.id],
    was = openForm(before, form.id),
    is = openForm(after, form.id)
  if (isRefusal(is)) return false
  if (old === undefined || isRefusal(was)) return true
  if (isLater(old.limit, form.limit) || isLater(timeOf(old.closes), timeOf(form.closes))) return true
  return Object.keys(is.table.fields).some((id) => {
    const [then, now] = [before, after].map((base) => base.tables[form.table]?.fields[id])
    return then === undefined || now === undefined || !(id in was.table.fields) || offersMore(then, now, [was, is], id)
  })
}
const optionsIn = ({ table }: OpenForm, id: string): readonly string[] => {
  const field = table.fields[id]
  return field?.kind === 'choice' || field?.kind === 'choices' ? field.options.map((option) => option.id) : []
}
/** Whether a question offers options or records that were there already, and that it did not offer. */
function offersMore(then: Field, now: Field, [was, is]: readonly [OpenForm, OpenForm], id: string): boolean {
  if (then.kind !== now.kind) return true
  if (then.kind === 'link' && now.kind === 'link') return !isNarrower(then.filter, now.filter)
  if (then.kind !== 'choice' && then.kind !== 'choices') return false
  const offered = optionsIn(was, id),
    known = then.options.map((option) => option.id)
  return optionsIn(is, id).some((option) => known.includes(option) && !offered.includes(option))
}

function viewShowsMore(
  before: Base,
  after: Base,
  { table: tableId, view: viewId, role }: LinkedView,
  isRedefined: boolean,
) {
  const [was, is] = [before, after].map((base) => {
    const table = base.tables[tableId],
      view = table?.views[viewId]
    return table === undefined || view === undefined || isLimited(base, role)
      ? undefined
      : { table, view, shown: tableIn(flatView(base, table, view)) }
  })
  if (is === undefined) return false
  if (was === undefined || !isNarrower(was.view.filter, is.view.filter)) return true
  if (Object.keys(is.shown.fields).some((id) => !(id in was.shown.fields))) return true
  if (!isRedefined) return false
  // Something is worked out in another way. That may be behind what the view shows, or what lets a record pass.
  return recordsOf(is.shown).some(({ id, values }) => {
    if (was.table.records[id] === undefined) return false
    const old = was.shown.records[id]
    return (
      old === undefined ||
      Object.values(is.table.fields).some(
        (field) => isWorkedOut(field) && field.id in is.shown.fields && !alike(old.values[field.id], values[field.id]),
      )
    )
  })
}
const tableIn = (base: Base): Table => {
  const [table] = Object.values(base.tables)
  if (table === undefined) throw new Error('A flat view has one table')
  return table
}
/** Whether whatever passes the new filter has passed the old one: it has the same rules, and perhaps more. */
function isNarrower(was: Filter | undefined, is: Filter | undefined): boolean {
  if (was === undefined || alike(was, is) || (was.rules.length === 0 && (was.groups ?? []).length === 0)) return true
  if (is === undefined || was.match !== 'all' || is.match !== 'all') return false
  const has = (parts: readonly unknown[] = [], more: readonly unknown[] = []) =>
    parts.every((part) => more.some((one) => alike(part, one)))
  return has(was.rules, is.rules) && has(was.groups, is.groups)
}
/** Whether a field is gone, became another kind or is worked out in another way. */
function redefines(before: Base, after: Base): boolean {
  const essence = ({ name: _name, order: _order, description: _description, ...rest }: Field) => rest
  return Object.values(before.tables).some(({ id, fields }) =>
    Object.values(fields).some((old) => {
      const now = after.tables[id]?.fields[old.id]
      return (
        now !== old &&
        (now === undefined || now.kind !== old.kind || (isWorkedOut(now) && !alike(essence(now), essence(old))))
      )
    }),
  )
}
