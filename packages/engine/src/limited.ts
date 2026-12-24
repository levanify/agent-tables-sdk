import { mayChange } from './access.ts'
import { type Change, type Done, type RawEdit, step, undoOf, whichOf } from './change.ts'
import { type Context, Puts } from './edits/edit.ts'
import { noteChange, startsOf } from './edits/keeping.ts'
import { repeated, tooManyLinks } from './edits/limits.ts'
import type { Base, Field, Row, Table, View } from './model.ts'
import { isRefusal, type Refusal, type Role, refuse } from './refusal.ts'
import type { Both } from './sight.ts'
import { apply, type Json, type Put, same, valueAt } from './tree.ts'
import { find } from './values.ts'

const building = () =>
  refuse(
    'not_allowed',
    'Not all of this base is open to you, so you change its records, comments and your own personal views. An owner can change how it is built',
  )
const lockedField = ({ name }: Field) => refuse('not_allowed', `You cannot change ${name}. An owner can say who may`)
const isTheirs = (view: Json | undefined, person: string): boolean =>
  (view as unknown as View | null | undefined)?.owner === person

/**
 * What is left of one edit by somebody who may not see or change everything: only records, comments and their own
 * views, and no field that they may not change. `base` is what they see.
 */
function permitted(
  base: Base,
  { edit, ...input }: RawEdit,
  puts: readonly Put[],
  context: Context,
  role: Role,
): readonly Put[] | Refusal {
  const isLocked = (table: Table, field: Field | undefined): field is Field =>
    field !== undefined && !mayChange(base, table, field, role)
  if (edit === 'addFromTemplate') {
    // The template itself may fill such a field, like a default does.
    const table = find('table', base.tables, String(input['table']))
    for (const name of isRefusal(table) ? [] : Object.keys((input['values'] as object | undefined) ?? {})) {
      const field = isRefusal(table) ? table : find('field', table.fields, name)
      if (!isRefusal(field) && !isRefusal(table) && isLocked(table, field)) return lockedField(field)
    }
  }
  const isOwnView = (at: string): boolean => {
    const place = at.split('/').slice(0, 4).join('/'),
      put = puts.find((one) => one.at === place),
      now = valueAt(base as unknown as Json, place)
    return (
      (now === null || isTheirs(now, context.by)) &&
      (put === undefined || put.after === null || isTheirs(put.after, context.by))
    )
  }
  const left: Put[] = []
  for (const put of puts) {
    const [top, tableId = '', part, id = '', what, value = ''] = put.at.split('/'),
      table = base.tables[tableId]
    if (top === 'comments') {
      left.push(put)
      continue
    }
    if (top !== 'tables' || table === undefined) return building()
    if (part === 'views') {
      if (isOwnView(put.at)) left.push(put)
      // Making room for their own view between others is only for the list of everybody.
      else if (what !== 'order' || !puts.some(({ at }) => at !== put.at && /\/views\/[^/]+$/.test(at) && isOwnView(at)))
        return building()
      continue
    }
    if (part !== 'records' || id === '') return building()
    if (what === 'values' && edit !== 'addFromTemplate' && isLocked(table, table.fields[value])) {
      if (edit === 'duplicateRecords') continue
      return lockedField(table.fields[value] as Field)
    }
    if (what !== undefined || put.after === null || edit === 'addFromTemplate') {
      left.push(put)
      continue
    }
    const row = put.after as unknown as Row,
      starts = new Map(startsOf(new Puts(base), table, context)),
      values = { ...row.values }
    for (const field of Object.values(table.fields)) {
      if (!isLocked(table, field)) continue
      const start = starts.get(field.id)
      if (same(values[field.id] as Json | undefined, start as Json | undefined)) continue
      if (edit !== 'duplicateRecords') return lockedField(field)
      if (start === undefined) delete values[field.id]
      else values[field.id] = start
    }
    left.push({ ...put, after: { ...row, values } as unknown as Json })
  }
  return left
}

const idTaken = () => refuse('invalid', 'One of the IDs cannot be used. Leave them out to get new ones')
const listOf = (value: Json | undefined): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : []
/** The same steps for the whole base. What the person does not see is kept as it is, and gets what is new for it. */
function carried({ whole, seen }: Both, steps: readonly Put[], context: Context): readonly Put[] | Refusal {
  const puts = new Puts(whole),
    changed = new Map<string, readonly [Table, string, string[]]>(),
    ends = new Map<string, { number: number; order: number; readonly seen: number }>()
  const endOf = (table: Table) => {
    let end = ends.get(table.id)
    if (end === undefined) {
      const most = (rows: Table['records'], of: 'number' | 'order') =>
        Object.values(rows).reduce((top, row) => Math.max(top, row[of]), 0)
      end = {
        number: most(table.records, 'number'),
        order: most(table.records, 'order'),
        seen: most(seen.tables[table.id]?.records ?? {}, 'order'),
      }
      ends.set(table.id, end)
    }
    return end
  }
  for (const { at, before, after } of steps) {
    const [top, tableId = '', part, id = '', what, value = ''] = at.split('/'),
      table = top === 'tables' ? whole.tables[tableId] : undefined
    // What they add is there for somebody else already.
    if (before === null && puts.now(at) !== null && at.split('/').length === (top === 'comments' ? 2 : 4))
      return idTaken()
    if (table === undefined || part !== 'records') puts.set(at, after)
    else if (what === undefined && after !== null) {
      const row = after as unknown as Row,
        end = endOf(table),
        known = seen.tables[tableId]?.fields ?? {},
        starts = startsOf(puts, table, context).filter(([field]) => known[field] === undefined)
      const isLast = row.order > end.seen
      if (isLast) end.order++
      puts.set(at, {
        ...row,
        number: ++end.number,
        order: isLast ? end.order : row.order,
        values: { ...Object.fromEntries(starts), ...row.values },
      })
    } else if (what === 'values') {
      const field = table.fields[value]
      const had = field?.kind === 'link' ? listOf(before) : [],
        // Links to records that they do not see stay, and they do not get to know of them.
        all = field?.kind === 'link' ? listOf(puts.now(at)) : [],
        wanted = listOf(after),
        kept = all.filter((one) => wanted.includes(one) || !had.includes(one))
      if (field?.kind === 'link') {
        const next = [...kept, ...wanted.filter((one) => !kept.includes(one))]
        puts.set(at, next.length === 0 ? null : next)
      } else puts.set(at, after)
      const place = `${tableId}/${id}`,
        about = changed.get(place) ?? ([table, id, []] as const)
      about[2].push(value)
      changed.set(place, about)
    } else if (what === 'stamps') puts.set(at, { ...(puts.now(at) as object | null), ...(after as object | null) })
    else puts.set(at, after)
  }
  // A field that they do not see can watch what they changed.
  for (const [table, id, fields] of changed.values())
    if (steps.some(({ at }) => at === `tables/${table.id}/records/${id}/changed`))
      noteChange(puts, table, id, fields, context)
  return puts.done()
}
/** One edit on the whole base, when working on what the person sees would lose something. */
function mergedWhole({ whole, seen }: Both, edit: RawEdit, context: Context, role: Role): readonly Put[] | Refusal {
  const table = find('table', seen.tables, String(edit['table']))
  if (isRefusal(table)) return table
  const take: Record<string, unknown> = {}
  for (const [name, from] of Object.entries((edit['take'] as object | undefined) ?? {})) {
    const field = find('field', table.fields, name)
    if (isRefusal(field)) return field
    take[field.id] = from
  }
  return step(whole, { ...edit, table: table.id, take }, context, role)
}
/** Each value that these steps leave in a field that the person sees, as a step of its own. */
const inSight = (seen: Base, puts: readonly Put[]): readonly Put[] =>
  puts.flatMap((put) => {
    const [top, table = '', part, , what, value = ''] = put.at.split('/'),
      fields = seen.tables[table]?.fields ?? {}
    if (top !== 'tables' || part !== 'records' || put.after === null) return []
    if (what === 'values') return fields[value] === undefined ? [] : [put]
    if (what !== undefined) return []
    return Object.entries((put.after as unknown as Row).values).flatMap(([field, after]) =>
      fields[field] === undefined ? [] : [{ at: `${put.at}/values/${field}`, before: null, after: after as Json }],
    )
  })

/**
 * The edits of somebody who may not see or change everything, worked out on what they see. So a refusal is only
 * about that, and nothing that they do not see can be named. With the whole base there, the same edits for it.
 */
export function limitedRequest(
  { seen, whole }: { readonly seen: Base; readonly whole?: Base },
  edits: readonly RawEdit[],
  context: Context,
  role: Role,
): { readonly seen: Done; readonly whole: Done | undefined } | Refusal {
  const puts: Put[] = [],
    wholePuts: Put[] = []
  let now = seen,
    wholeNow = whole
  for (const [index, one] of edits.entries()) {
    const no = ({ refused, message }: Refusal) => refuse(refused, whichOf(edits, index) + message)
    const made = step(now, one, context, role)
    if (isRefusal(made)) return no(made)
    const left = permitted(now, one, made, context, role)
    if (isRefusal(left)) return no(left)
    const next = apply(now, left)
    if (isRefusal(next)) return no(next)
    if (wholeNow !== undefined) {
      const both = { whole: wholeNow, seen: now },
        steps = one.edit === 'mergeRecords' ? mergedWhole(both, one, context, role) : carried(both, left, context)
      if (isRefusal(steps)) return no(steps)
      const wholeNext = apply(wholeNow, steps)
      if (isRefusal(wholeNext)) return no(wholeNext)
      wholePuts.push(...steps)
      wholeNow = wholeNext
    }
    puts.push(...left)
    now = next
  }
  const no = repeated(now, puts) ?? tooManyLinks(now, puts)
  if (no !== undefined) return no
  if (puts.length === 0) return refuse('no_change', 'That changes nothing')
  const done = { base: now, puts }
  if (wholeNow === undefined) return { seen: done, whole: undefined }
  const same = repeated(wholeNow, inSight(seen, wholePuts))
  if (same !== undefined) return same
  if (repeated(wholeNow, wholePuts) !== undefined || tooManyLinks(wholeNow, wholePuts) !== undefined)
    return refuse('invalid', 'That does not fit with what is in this base already. An owner can see why')
  return { seen: done, whole: { base: wholeNow, puts: wholePuts } }
}

/** What is said when records were pushed along. It is the same whether there are such records or not. */
export const unseenStay = 'Records that you do not see did not move, also where they wait for one that did'
/** Whether some of these edits push records that wait for others along with them. */
export const pushesOthers = (base: Base, edits: readonly RawEdit[]): boolean =>
  edits.some(({ edit, table: tableName, view: viewName, push }) => {
    if (edit !== 'moveInTime') return false
    const table = find('table', base.tables, String(tableName)),
      view = isRefusal(table) ? table : find('view', table.views, String(viewName))
    return !isRefusal(view) && (push ?? view.push ?? 'never') !== 'never'
  })

/** Takes back a change that somebody with a limited view made, if it is all about what they still see and may change. */
export function limitedUndo(
  { whole, seen }: Both,
  change: Pick<Change, 'puts'>,
  see: (base: Base) => Base,
  person: string,
  role: Role,
): Done | Refusal {
  const no = refuse('not_allowed', 'You cannot change everything that is in this any more, so it cannot be undone')
  const isFine = (then: Base, { at, before, after }: Put): boolean => {
    const [top, tableId = '', part, id = '', what, value = ''] = at.split('/')
    if (top === 'comments') return [seen, then].some(({ comments }) => comments[tableId] !== undefined)
    const table = seen.tables[tableId]
    if (top !== 'tables' || table === undefined) return false
    if (part === 'views') {
      if (what !== undefined) return whole.tables[tableId]?.views[id]?.owner === person
      return [before, after].every((one) => one === null || isTheirs(one, person))
    }
    if (part !== 'records') return false
    const rows = [seen, then].flatMap((one) => one.tables[tableId]?.records[id] ?? [])
    if (rows.length === 0) return false
    if (what !== 'values') return true
    const field = table.fields[value]
    return field !== undefined && mayChange(seen, table, field, role)
  }
  const back = undoOf(whole, change)
  // Why it no longer fits can be something that they do not see, so that is all that is said.
  if (isRefusal(back)) return back.refused === 'changed_since' ? back : no
  const then = see(back.base)
  return back.puts.every((put) => isFine(then, put)) ? back : no
}
