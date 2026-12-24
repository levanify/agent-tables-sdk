import { type Cell, cell } from './cells.ts'
import type { Base, Field, Row, Table, View } from './model.ts'

/** Days are counted from 1970, so that adding them is plain arithmetic and no clock change matters. */
export const dayNumber = (day: string): number => Math.round(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / 86_400_000)

export interface Task {
  readonly row: Row
  readonly first: number
  readonly last: number
  readonly isMilestone: boolean
  /** From 0 to 1. */
  readonly done: number | undefined
  /** If this ends later, the last task of all ends later too. */
  readonly isCritical: boolean
}
/** One task that has to end before another starts. */
export interface Tie {
  readonly from: string
  readonly to: string
  /** The two wait for each other, maybe through others, so neither could ever start. */
  readonly isLoop: boolean
  /** The second one starts too early. */
  readonly isLate: boolean
}
export interface Plan {
  readonly tasks: readonly Task[]
  readonly ties: readonly Tie[]
}

/** How much of a task is done, from 0 to 1. */
export function doneOf(field: Field, value: Cell): number | undefined {
  if (field.kind === 'checkbox') return value === true ? 1 : 0
  if (typeof value !== 'number') return undefined
  // A percentage is kept as 0.5. Any other number is one of a hundred, and a worked-out one can be either.
  const share =
    field.kind === 'rating'
      ? value / (field.most ?? 5)
      : (field.kind === 'number' && field.format === 'percent') || (field.kind !== 'number' && value <= 1)
        ? value
        : value / 100
  return Math.min(1, Math.max(0, share))
}

type Pair = readonly [from: string, to: string]
const turned = (pairs: readonly Pair[]) => pairs.map(([from, to]): Pair => [to, from])
function nextOf(pairs: readonly Pair[]): ReadonlyMap<string, readonly string[]> {
  const next = new Map<string, string[]>()
  for (const [from, to] of pairs) {
    const list = next.get(from)
    if (list === undefined) next.set(from, [to])
    else list.push(to)
  }
  return next
}
/** Takes away, again and again, what nothing leads to. Gives them in that order. Loops never come. */
function peel(ids: readonly string[], pairs: readonly Pair[]): readonly string[] {
  const count = new Map(ids.map((id) => [id, 0])),
    next = nextOf(pairs)
  for (const [, to] of pairs) count.set(to, (count.get(to) ?? 0) + 1)
  const free = ids.filter((id) => count.get(id) === 0)
  for (let at = 0; at < free.length; at++)
    for (const to of next.get(free[at] ?? '') ?? []) {
      const left = (count.get(to) ?? 0) - 1
      count.set(to, left)
      if (left === 0) free.push(to)
    }
  return free
}

/** Whether a record that starts after another one would, in the end, wait for itself. */
export function wouldLoop(base: Base, table: Table, after: Field, record: string, waitsFor: string): boolean {
  const seen = new Set<string>(),
    open = [waitsFor]
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    if (id === record) return true
    if (seen.has(id)) continue
    seen.add(id)
    const row = table.records[id],
      waits = row === undefined ? undefined : cell(base, table, row, after)
    if (Array.isArray(waits)) open.push(...(waits as readonly string[]))
  }
  return false
}

/** The records of a gantt with their dates, what waits for what, and which ones decide when everything is done. */
export function planOf(base: Base, table: Table, view: View, rows: readonly Row[]): Plan {
  const at = (id: string | undefined) => (id === undefined ? undefined : table.fields[id])
  const start = at(view.start),
    end = at(view.end),
    after = at(view.after),
    progress = at(view.progress)
  const day = (row: Row, field: Field | undefined) => {
    const value = field === undefined ? undefined : cell(base, table, row, field)
    return typeof value === 'string' ? dayNumber(value) : undefined
  }
  const dated = new Map<string, Omit<Task, 'isCritical'>>()
  for (const row of rows) {
    const from = day(row, start),
      to = day(row, end),
      first = from ?? to
    if (first === undefined) continue
    dated.set(row.id, {
      row,
      first,
      last: Math.max(first, to ?? first),
      isMilestone: end !== undefined && (from === undefined || to === undefined),
      done: progress === undefined ? undefined : doneOf(progress, cell(base, table, row, progress)),
    })
  }
  const pairs: Pair[] = []
  if (after?.kind === 'link' && after.table === table.id)
    for (const { row } of dated.values()) {
      const waits = cell(base, table, row, after)
      if (Array.isArray(waits))
        for (const from of waits as readonly string[]) if (dated.has(from)) pairs.push([from, row.id])
    }
  // What stays when it is peeled from both ends are the loops, and what lies between two of them.
  const ids = [...dated.keys()],
    loose = new Set([...peel(ids, pairs), ...peel(ids, turned(pairs))])
  const isLoop = ([from, to]: Pair) => !loose.has(from) && !loose.has(to),
    back = turned(pairs.filter((pair) => !isLoop(pair))),
    before = nextOf(back)
  // From the last task back: the last day each one can end on without moving the end of them all.
  let ends = Number.NEGATIVE_INFINITY
  for (const { last } of dated.values()) ends = Math.max(ends, last)
  const latest = new Map<string, number>(),
    limit = (id: string) => latest.get(id) ?? ends
  for (const id of peel(ids, back)) {
    const task = dated.get(id)
    if (task === undefined) continue
    const starts = limit(id) - (task.last - task.first)
    for (const from of before.get(id) ?? []) latest.set(from, Math.min(limit(from), starts - 1))
  }
  return {
    tasks: [...dated.values()].map((task) => ({ ...task, isCritical: task.last >= limit(task.row.id) })),
    ties: pairs.map((pair) => {
      const [from, to] = pair
      return { from, to, isLoop: isLoop(pair), isLate: (dated.get(to)?.first ?? 0) < (dated.get(from)?.last ?? 0) }
    }),
  }
}
