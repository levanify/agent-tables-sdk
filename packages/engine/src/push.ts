import { cell, nameOf } from './cells.ts'
import { type Base, type FieldOf, type Push, recordsOf, type Table, type View } from './model.ts'
import { nextOf, type Pair, peel } from './plan.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import {
  addWorkdays,
  type Dates,
  dayNumber,
  isTimed,
  minuteOf,
  onDay,
  shifted,
  toWork,
  workdaysBetween,
} from './workdays.ts'

const aDay = 1_440

/** The fields of a view that moving a record writes. */
export interface DateFields {
  readonly start: FieldOf<'date'>
  readonly end: FieldOf<'date'> | undefined
}
export function dateFieldsOf(table: Table, view: View): DateFields | Refusal {
  const start = table.fields[view.start ?? ''],
    end = table.fields[view.end ?? '']
  if (start === undefined) return refuse('invalid', `${view.name} has no date field, so nothing can move in it`)
  for (const field of [start, end])
    if (field !== undefined && field.kind !== 'date')
      return refuse('invalid', `${field.name} is worked out by itself, so nothing can move in ${view.name}`)
  return { start: start as FieldOf<'date'>, end: end as FieldOf<'date'> | undefined }
}
export function datesOf(table: Table, { start, end }: DateFields, id: string): Dates {
  const at = (field: FieldOf<'date'> | undefined) => {
    const value = table.records[id]?.values[field?.id ?? '']
    return typeof value === 'string' ? value : undefined
  }
  return { start: at(start), end: at(end) }
}

/** The time a record takes, in minutes from 1970. A day without a time is taken whole. */
interface Room {
  readonly from: number
  readonly to: number
  /** It has only one of its two dates. That is a moment, which can be any time of its day. */
  readonly isMilestone: boolean
}
function roomOf({ start, end }: Dates, hasEnd: boolean): Room | undefined {
  const first = start ?? end,
    last = end ?? start
  if (first === undefined || last === undefined) return undefined
  const from = minuteOf(first),
    isMilestone = hasEnd && (start === undefined || end === undefined)
  return {
    from,
    to: isMilestone ? from : Math.max(from, minuteOf(last) + (isTimed(last) ? 0 : aDay)),
    isMilestone,
  }
}
const each = ({ start, end }: Dates, turn: (value: string) => string): Dates => ({
  ...(start === undefined ? {} : { start: turn(start) }),
  ...(end === undefined ? {} : { end: turn(end) }),
})
const byWorkdays = (dates: Dates, count: number): Dates =>
  each(dates, (value) => onDay(value, addWorkdays(dayNumber(value), count)))

/** Moves a record later, as little as it takes, so that it does not start before `need`. */
function notBefore(dates: Dates, need: number, hasEnd: boolean, isWork: boolean): Dates {
  const room = roomOf(dates, hasEnd),
    first = dates.start ?? dates.end
  if (room === undefined || first === undefined) return dates
  const isWhole = !isTimed(first),
    // A milestone may stand on the day that the one before it ends.
    slack = room.isMilestone && isWhole ? aDay : 0
  if (room.from + slack >= need) return dates
  if (!isWhole && !isWork) return each(dates, (value) => shifted(value, need - room.from))
  // The hour stays, so with a time it is the first day on which that hour is late enough.
  const hour = isWhole ? 0 : room.from - dayNumber(first) * aDay,
    day = Math.ceil((need - hour - slack) / aDay)
  return isWork
    ? byWorkdays(dates, workdaysBetween(dayNumber(first), toWork(day, 1)))
    : each(dates, (value) => shifted(value, (day - dayNumber(first)) * aDay))
}

/** Which record waits for which, through the link a gantt has for that. */
function tiesOf(base: Base, table: Table, view: View): readonly Pair[] {
  const after = table.fields[view.after ?? '']
  if (after?.kind !== 'link' || after.table !== table.id) return []
  return recordsOf(table).flatMap((row) => {
    const waits = cell(base, table, row, after)
    return Array.isArray(waits) ? (waits as readonly string[]).map((from): Pair => [from, row.id]) : []
  })
}
/** The names of some records that wait for each other in a ring, out of those that never come free. */
function ringIn(base: Base, table: Table, stuck: ReadonlySet<string>, ties: readonly Pair[]): Refusal {
  const before = new Map(ties.filter(([from, to]) => stuck.has(from) && stuck.has(to)).map(([from, to]) => [to, from])),
    path: string[] = []
  for (let id = [...stuck][0]; id !== undefined; id = before.get(id)) {
    const at = path.indexOf(id)
    if (at < 0) {
      path.push(id)
      continue
    }
    const names = path.slice(at).toReversed(),
      shown = names.slice(0, 10).map((one) => `"${nameOf(base, table, one)}"`)
    return refuse(
      'invalid',
      names.length === 1
        ? `${shown[0]} waits for itself, so what follows it cannot move along. Take that link away first`
        : `${shown.join(', ')}${names.length > shown.length ? ` and ${names.length - shown.length} more` : ''} wait for each other, so none of them can move along. Take one of the links away first`,
    )
  }
  return refuse('invalid', 'Some records wait for each other, so none of them can move along')
}

/**
 * The dates of these records and of all that wait for them, also through others, so that none starts before the
 * one it waits for ends. "overlap" moves only what would start too early, and only as far as needed. "keep" also
 * keeps the time between two records, so what follows comes earlier too, unless another record holds it back.
 * The records that are given get exactly their dates.
 */
export function pushed(
  base: Base,
  table: Table,
  view: View,
  moves: ReadonlyMap<string, Dates>,
  push: Push,
): ReadonlyMap<string, Dates> | Refusal {
  if (push === 'never') return moves
  const fields = dateFieldsOf(table, view)
  if (isRefusal(fields)) return fields
  const hasEnd = fields.end !== undefined,
    isWork = view.workdays === true,
    room = (id: string) => roomOf(done.get(id) ?? datesOf(table, fields, id), hasEnd),
    done = new Map<string, Dates>(moves)
  // A record without dates is not in the plan, so nothing moves through it.
  const ties = tiesOf(base, table, view).filter(([from, to]) => room(from) !== undefined && room(to) !== undefined),
    next = nextOf(ties),
    waits = nextOf(ties.map(([from, to]): Pair => [to, from])),
    reached = new Set(moves.keys())
  for (const id of reached) for (const to of next.get(id) ?? []) reached.add(to)
  const inside = ties.filter(([from]) => reached.has(from)),
    order = peel([...reached], inside)
  if (order.length < reached.size) {
    const free = new Set(order)
    return ringIn(base, table, new Set([...reached].filter((id) => !free.has(id))), inside)
  }
  /** When each milestone is over. One that waits for a record that ends on its day is over with that day. */
  const over = new Map<string, number>()
  const endOf = (id: string): number => over.get(id) ?? room(id)?.to ?? Number.NEGATIVE_INFINITY
  /** How far the end of a record has moved: in working days, or in minutes. */
  const endMoved = (id: string): number => {
    const now = done.get(id),
      was = datesOf(table, fields, id),
      from = was.end ?? was.start,
      to = now?.end ?? now?.start
    if (from === undefined || to === undefined) return 0
    return isWork ? workdaysBetween(dayNumber(from), dayNumber(to)) : minuteOf(to) - minuteOf(from)
  }
  for (const id of order) {
    const ahead = waits.get(id) ?? [],
      moved = ahead.filter((one) => done.has(one)),
      was = datesOf(table, fields, id)
    if (!moves.has(id) && moved.length > 0) {
      const need = Math.max(...moved.map(endOf)),
        by = push === 'keep' ? Math.max(...ahead.map(endMoved)) : 0,
        along = by === 0 ? was : isWork ? byWorkdays(was, by) : each(was, (value) => shifted(value, by)),
        dates = notBefore(along, need, hasEnd, isWork)
      if (dates.start !== was.start || dates.end !== was.end) done.set(id, dates)
    }
    const now = room(id)
    if (now?.isMilestone === true) over.set(id, Math.min(now.from + aDay, Math.max(now.from, ...ahead.map(endOf))))
  }
  return done
}
