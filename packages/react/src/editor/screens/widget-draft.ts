import {
  type Base,
  type ButtonWidget,
  type ChartWidget,
  canFill,
  type Dashboard,
  type FormWidget,
  type HeaderWidget,
  isRefusal,
  type Json,
  type Measure,
  partsOfChart,
  type ReviewWidget,
  readWhen,
  reviewFor,
  type Table,
  type TextWidget,
  tableOf,
  type Value,
  type ViewChart,
  valueIn,
  type Widget,
  widgetParts,
} from '@agent-tables/engine'
import { chartDraft, chartOfDraft } from './chart-fields.tsx'

/** A field of a list, a review or a form. Each of them keeps what it knows. */
export interface FieldDraft {
  readonly field: string
  readonly edits?: boolean
  readonly required?: boolean
  readonly label?: string | undefined
}
type Shared = Partial<
  Omit<ChartWidget, 'kind' | 'fields' | 'title' | 'measure'> &
    Pick<HeaderWidget, 'text' | 'color'> &
    Pick<TextWidget, 'extension'> &
    Pick<ButtonWidget, 'does'> &
    Pick<ReviewWidget, 'buttons' | 'comments'> &
    Pick<FormWidget, 'values' | 'button'>
>
/** A widget that is not finished. Only what its kind has is saved. */
export type Draft = Shared & {
  readonly title: string
  readonly kind: Widget['kind']
  readonly measure: Measure
  readonly fields?: readonly FieldDraft[]
}
export type SetPart = <Part extends keyof Draft>(part: Part, value: Draft[Part] | undefined) => void
export const isChartKind = (kind: Widget['kind']): kind is ViewChart['kind'] => kind in partsOfChart

/** Values that can still be written. A field or option that was deleted takes its value along. */
const livingValues = (
  base: Base,
  table: Table,
  values: Readonly<Record<string, Value>>,
): Readonly<Record<string, Value>> =>
  Object.fromEntries(
    Object.entries(values).filter(([id, value]) => {
      const field = table.fields[id]
      if (field === undefined || !canFill(field)) return false
      const isWord = field.kind === 'date' ? readWhen(value) !== undefined : Array.isArray(value) && value[0] === 'me'
      return isWord || !isRefusal(valueIn(base, field, value as Json))
    }),
  )
function stillFollowing(base: Base, page: Dashboard, widget: Widget): Widget {
  if (!('follows' in widget) || widget.follows === undefined) return widget
  const { follows, ...rest } = widget,
    { link } = follows,
    isThere =
      reviewFor(page, widget) !== undefined &&
      (link === undefined || base.tables[tableOf(widget)]?.fields[link]?.kind === 'link')
  return isThere ? widget : (rest as Widget)
}
/** The draft without what was deleted, so that it can be chosen again. */
export function draftOf(base: Base, page: Dashboard, widget: Widget): Draft {
  const count = { how: 'count' } as const
  const kept = stillFollowing(base, page, widget)
  if (kept.kind === 'text' || kept.kind === 'header') return { ...kept, measure: count }
  if (kept.kind === 'button') {
    const { does, ...rest } = kept,
      table = does.kind === 'add' ? base.tables[does.table] : undefined,
      isGone =
        (does.kind === 'run' && base.workflows[does.workflow]?.when !== 'pressed') ||
        (does.kind === 'page' && base.dashboards[does.page] === undefined) ||
        (does.kind === 'add' && table === undefined)
    return {
      ...rest,
      measure: count,
      ...(isGone
        ? {}
        : {
            does:
              does.kind === 'add' && table !== undefined
                ? { ...does, values: livingValues(base, table, does.values) }
                : does,
          }),
    }
  }
  const table = base.tables[kept.table],
    has = (id: string) => table?.fields[id] !== undefined
  if (kept.kind === 'form') {
    const { values, fields, ...rest } = kept
    return {
      ...rest,
      measure: count,
      fields: fields.filter(({ field }) => has(field)),
      ...(values === undefined || table === undefined ? {} : { values: livingValues(base, table, values) }),
    }
  }
  const { sorts, ...rest } = kept,
    order = sorts === undefined ? {} : { sorts: sorts.filter(({ field }) => has(field)) }
  if (rest.kind === 'review') {
    const { buttons, fields, ...others } = rest
    return {
      ...others,
      ...order,
      measure: count,
      fields: fields.filter(({ field }) => has(field)),
      ...(buttons === undefined || table === undefined
        ? {}
        : { buttons: buttons.map((one) => ({ ...one, values: livingValues(base, table, one.values) })) }),
    }
  }
  const { fields, ...chart } = rest
  return {
    ...chartDraft(table, chart),
    ...order,
    ...(fields === undefined ? {} : { fields: fields.filter(has).map((field) => ({ field })) }),
  }
}
const isFilled = (value: unknown): boolean =>
  value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)
export function finished(draft: Draft, table: Table | undefined) {
  const { id, title, kind, wide = false, place, filter, fields } = draft,
    parts: Readonly<Record<string, unknown>> = {
      ...draft,
      ...(table !== undefined && isChartKind(kind) ? chartOfDraft(table, { ...draft, kind }) : {}),
      fields: fields?.map((one) =>
        kind === 'review'
          ? { field: one.field, edits: one.edits === true }
          : kind === 'form'
            ? {
                field: one.field,
                required: one.required === true,
                ...(one.label === undefined ? {} : { label: one.label }),
              }
            : one.field,
      ),
    }
  const hasTable = kind !== 'text' && kind !== 'header' && kind !== 'button'
  return {
    ...(id === undefined ? {} : { id }),
    title: title.trim(),
    kind,
    wide,
    ...(place === undefined ? {} : { place }),
    ...(hasTable ? { table: table?.id } : {}),
    ...(hasTable && kind !== 'form' && filter !== undefined ? { filter } : {}),
    ...(isChartKind(kind) ? { measure: parts.measure } : {}),
    ...Object.fromEntries(widgetParts[kind].flatMap((part) => (isFilled(parts[part]) ? [[part, parts[part]]] : []))),
  }
}
export type FinishedWidget = ReturnType<typeof finished>
