import {
  type Base,
  branches,
  type Field,
  fieldsIn,
  groupsOf,
  nameField,
  type Row,
  type Table,
  type View,
} from '@agent-tables/engine'
import { sayCount } from '../../words/say.ts'
import { type Line, linesOf } from '../views/lines.ts'

export type Way = 'portrait' | 'landscape'
/** The part of a page that can be printed on, in pixels. It fits on A4 and on Letter, below a title. */
export interface Paper {
  readonly width: number
  readonly room: number
}
export const papers: Readonly<Record<Way, Paper>> = {
  portrait: { width: 700, room: 900 },
  landscape: { width: 960, room: 640 },
}
/** Above this many records it asks once more, because that is a lot of paper. */
export const askAbove = 2_000

/** The fields that a view shows, in its order. The name of a record always comes first. */
export const fieldsShown = (table: Table, view: View): readonly Field[] =>
  fieldsIn(table, view).filter((field) => field === nameField(table) || !view.hidden.includes(field.id))
/** The view as if it showed only these fields. */
export const withOnly = (table: Table, view: View, fields: ReadonlySet<string>): View => ({
  ...view,
  hidden: fieldsIn(table, view).flatMap(({ id }) => (fields.has(id) || id === nameField(table)?.id ? [] : [id])),
})
/** Every record under the headings of its groups, also of the ones that are shut on the screen. */
export function paperLines(base: Base, table: Table, view: View, rows: readonly Row[]): readonly Line[] {
  const by = groupsOf(table, view)
  return linesOf(
    rows,
    by.length === 0 ? undefined : branches(base, table, rows, by, view.hideEmptyGroups !== true),
    new Set(),
    false,
  )
}
/** Parts one after the other, each as many as fit in the room. What is too high on its own gets a page of its own. */
export function inPages<Item>(
  items: readonly Item[],
  highOf: (item: Item) => number,
  room: number,
): readonly (readonly Item[])[] {
  const pages: Item[][] = []
  let left = 0
  for (const item of items) {
    const high = highOf(item),
      page = pages.at(-1)
    if (page === undefined || high > left) {
      pages.push([item])
      left = room - high
    } else {
      page.push(item)
      left -= high
    }
  }
  return pages
}
/** The hours of a day worth printing: from 8 to 18, and whatever else has a record in it. */
export function hoursSeen(spans: readonly { readonly from?: number | undefined; readonly to: number }[]): {
  readonly from: number
  readonly to: number
} {
  let from = 8,
    to = 18
  for (const span of spans) {
    if (span.from === undefined) continue
    from = Math.min(from, Math.floor(span.from / 60))
    to = Math.max(to, Math.min(24, Math.ceil(span.to / 60)))
  }
  return { from, to }
}
export const countText = (count: number): string => sayCount(count, '{count} record', '{count} records')
