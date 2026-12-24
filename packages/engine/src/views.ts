import { keepRules, rulesIn } from './filters.ts'
import {
  type Base,
  type Color,
  type ColorBy,
  type Field,
  type Filter,
  fieldsOf,
  type Row,
  type Sort,
  type Table,
  type View,
} from './model.ts'
import { passesAll } from './query.ts'

/** What a view keeps besides its name, filter, order and dates. */
export type ViewSettings = Pick<
  View,
  'kind' | 'groups' | 'hideEmptyGroups' | 'rowHeight' | 'colorBy' | 'summaries' | 'frozen' | 'fieldOrder' | 'locked'
> & { readonly group?: string | undefined }

/** The fields in the order of the view. The one that names the records always comes first. */
export function fieldsIn(table: Table, { fieldOrder }: Pick<View, 'fieldOrder'>): readonly Field[] {
  const all = fieldsOf(table),
    [first] = all
  if (fieldOrder === undefined || first === undefined) return all
  const places = new Map(fieldOrder.map((id, at) => [id, at])),
    placeOf = (field: Field) => (field === first ? -1 : (places.get(field.id) ?? fieldOrder.length))
  return [...all].sort((a, b) => placeOf(a) - placeOf(b))
}
/** What a grid is grouped by, without fields that are gone. */
export const groupsOf = (table: Table, { kind, group, groups }: ViewSettings): readonly Sort[] =>
  (groups ?? (kind === 'grid' && group !== undefined ? [{ field: group, down: false }] : [])).filter(
    ({ field }) => table.fields[field] !== undefined,
  )

/** The filter without rules on fields that are gone. Undefined if nothing is left of it. */
function filterLeft(table: Table, filter: Filter): Filter | undefined {
  return rulesIn(filter).length === 0 ? filter : keepRules(filter, ({ field }) => table.fields[field] !== undefined)
}
/** What gives the colors, without what a deleted field left behind. */
export function colorByOf(table: Table, { colorBy }: Pick<View, 'colorBy'>): ColorBy | undefined {
  if (colorBy === undefined) return undefined
  if ('field' in colorBy) return table.fields[colorBy.field]?.kind === 'choice' ? colorBy : undefined
  const conditions = colorBy.conditions.flatMap((condition) => {
    const filter = filterLeft(table, condition.filter),
      isThere = condition.field === undefined || table.fields[condition.field] !== undefined
    return filter === undefined || !isThere ? [] : [{ ...condition, filter }]
  })
  return conditions.length === 0 ? undefined : { conditions }
}
/** Gives the color of a record, or with a field the color of that one cell. */
export function colorsIn(
  base: Base,
  table: Table,
  view: Pick<View, 'colorBy'>,
): (row: Row, field?: string) => Color | undefined {
  const by = colorByOf(table, view)
  if (by === undefined) return () => undefined
  if ('conditions' in by)
    return (row, field) =>
      by.conditions.find((one) => one.field === field && passesAll(base, table, row, one.filter))?.color
  const choice = table.fields[by.field],
    colors = new Map(choice?.kind === 'choice' ? choice.options.map(({ id, color }) => [id, color]) : [])
  return (row, field) => (field === undefined ? colors.get(String(row.values[by.field])) : undefined)
}
