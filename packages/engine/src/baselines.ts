import { cell } from './cells.ts'
import { type Base, type Baseline, inOrder, type Table, type View } from './model.ts'
import { dayNumber } from './workdays.ts'

export const baselinesOf = (table: Table): readonly Baseline[] => inOrder(table.baselines ?? {})
const areThere = (table: Table, { start, end }: Pick<Baseline, 'start' | 'end'>): boolean =>
  table.fields[start] !== undefined && (end === undefined || table.fields[end] !== undefined)
type Dated = Pick<View, 'start' | 'end' | 'baseline'>
/** The saved plan that a view shows. One that was taken from other dates, or dates that are gone, says nothing. */
export function baselineIn(table: Table, { start, end, baseline }: Dated): Baseline | undefined {
  const found = baseline === undefined ? undefined : table.baselines?.[baseline]
  return found !== undefined && found.start === start && found.end === end && areThere(table, found) ? found : undefined
}
/** The saved plans that a view with these dates can show. */
export const baselinesFor = (table: Table, view: Pick<View, 'start' | 'end'>): readonly Baseline[] =>
  baselinesOf(table).filter(({ id }) => baselineIn(table, { ...view, baseline: id }) !== undefined)
/** The first and last day of a record as it is now. */
export function plannedIn(
  base: Base,
  table: Table,
  { start, end }: Pick<Baseline, 'start' | 'end'>,
  record: string,
): readonly [first: string, last: string] | undefined {
  const row = table.records[record],
    day = (id: string | undefined) => {
      const field = table.fields[id ?? ''],
        value = field === undefined || row === undefined ? undefined : cell(base, table, row, field)
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : undefined
    }
  const from = day(start) ?? day(end),
    to = day(end) ?? from
  if (from === undefined || to === undefined) return undefined
  const isTurned = to < from
  return [from, isTurned ? from : to]
}
/** How many days later a record ends than it did in a plan. Less than 0 is earlier. */
export function slippedIn(base: Base, table: Table, plan: Baseline, record: string): number | undefined {
  const then = plan.days[record],
    now = plannedIn(base, table, plan, record)
  return then === undefined || now === undefined ? undefined : dayNumber(now[1]) - dayNumber(then[1])
}
/** The plans of a table whose records got new IDs. */
export function copiedBaselines(table: Table, copies: ReadonlyMap<string, string>): Pick<Table, 'baselines'> {
  if (table.baselines === undefined || copies.size === 0) return {}
  return {
    baselines: Object.fromEntries(
      baselinesOf(table).map((plan) => [
        plan.id,
        {
          ...plan,
          days: Object.fromEntries(
            Object.entries(plan.days).flatMap(([id, days]) => {
              const to = copies.get(id)
              return to === undefined ? [] : [[to, days]]
            }),
          ),
        },
      ]),
    ),
  }
}
