import { Schema } from 'effect'
import { baselineIn } from '../baselines.ts'
import { type Base, type Field, pushes, scales, type Table, type View } from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { list } from '../schema.ts'
import { find } from '../values.ts'
import { canBeProgress, canPlace, isNumeric, isOwnLink, scalesOf } from '../view-fields.ts'
import { viewChartIn, viewChartInput } from './chart-parts.ts'
import { fieldKey, key } from './edit.ts'

/** The settings that only some kinds of view have. */
export const extrasParts = {
  scale: Schema.optional(Schema.NullOr(Schema.Literals(scales))).annotate({
    description: 'How much time it opens with. calendar: month, week, day or list. timeline and gantt: day to year',
  }),
  total: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'kanban: the number to add up for each lane',
  }),
  after: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'gantt: the link of this table to itself with the records that have to end first',
  }),
  progress: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'gantt: how much is done: a percentage, a number up to 100, a rating or a checkbox',
  }),
  workdays: Schema.optional(Schema.Boolean).annotate({
    description: 'gantt: moving a record in the page skips Saturdays and Sundays',
  }),
  push: Schema.optional(Schema.Literals(pushes)).annotate({
    description:
      'gantt: what happens to the records that wait for one that moves in the page or with moveInTime. never: nothing. overlap: they move only as far as needed. keep: the time between them stays the same',
  }),
  critical: Schema.optional(Schema.Boolean).annotate({ description: 'gantt: opens with the critical path' }),
  baseline: Schema.optional(Schema.NullOr(key)).annotate({
    description: 'gantt: the saved plan, made with addBaseline, that shows under the bars',
  }),
  parent: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'list: the link of this table to itself with the record that each one stands under',
  }),
  below: Schema.optional(Schema.NullOr(list(fieldKey, 2))).annotate({
    description: 'list, instead of parent: the link to the records under each one, and then a link of that table',
  }),
  cards: Schema.optional(Schema.Literals(['small', 'medium', 'large'])).annotate({
    description: 'gallery: how large the cards are',
  }),
  chart: Schema.optional(Schema.NullOr(viewChartInput)).annotate({
    description: 'chart: what is drawn from the records of the view',
  }),
  place: Schema.optional(Schema.NullOr(fieldKey)).annotate({
    description: 'map: the location field that says where each record is',
  }),
}
type Parts = { readonly [Part in keyof typeof extrasParts]?: (typeof extrasParts)[Part]['Type'] }
type Extras = Pick<View, keyof typeof extrasParts>

export function extrasIn(
  base: Base,
  table: Table,
  kind: View['kind'],
  { scale, total, after, progress, workdays, push, critical, baseline, parent, below, cards, chart, place }: Parts,
): Extras | Refusal {
  const only = (part: string, of: View['kind']) => refuse('invalid', `Only a ${of} has "${part}"`)
  let extras: Extras = {}
  if (scale !== undefined && scale !== null) {
    const fit = scalesOf(kind)
    if (!fit.includes(scale))
      return refuse('invalid', fit.length === 0 ? `A ${kind} has no scale` : `A ${kind} opens with ${fit.join(', ')}`)
    extras = { ...extras, scale }
  }
  if (cards !== undefined) {
    if (kind !== 'gallery') return only('cards', 'gallery')
    extras = { ...extras, cards }
  }
  if (chart !== undefined && chart !== null) {
    if (kind !== 'chart') return only('chart', 'chart')
    const drawn = viewChartIn(table, chart)
    if (isRefusal(drawn)) return drawn
    extras = { ...extras, chart: drawn }
  }
  if (workdays !== undefined) {
    if (kind !== 'gantt') return only('workdays', 'gantt')
    extras = { ...extras, workdays }
  }
  if (push !== undefined) {
    if (kind !== 'gantt') return only('push', 'gantt')
    extras = { ...extras, push }
  }
  if (critical !== undefined) {
    if (kind !== 'gantt') return only('critical', 'gantt')
    extras = { ...extras, critical }
  }
  if (baseline !== undefined && baseline !== null) {
    if (kind !== 'gantt') return only('baseline', 'gantt')
    const found = find('saved plan', table.baselines ?? {}, baseline)
    if (isRefusal(found)) return found
    extras = { ...extras, baseline: found.id }
  }
  const fields = [
    ['total', total, 'kanban', isNumeric, 'is not a number'],
    ['after', after, 'gantt', isOwnLink(table), `does not link to ${table.name} itself`],
    ['progress', progress, 'gantt', canBeProgress, 'is not a number'],
    ['parent', parent, 'list', isOwnLink(table), `does not link to ${table.name} itself`],
    ['place', place, 'map', canPlace, 'is not a location'],
  ] as const
  for (const [part, key, of, fits, problem] of fields) {
    if (key === undefined || key === null) continue
    const field = find('field', table.fields, key)
    if (isRefusal(field)) return field
    if (kind !== of) return only(part, of)
    if (!fits(field)) return refuse('invalid', `${field.name} ${problem}`)
    extras = { ...extras, [part]: field.id }
  }
  if (below === undefined || below === null || below.length === 0) return extras
  if (kind !== 'list') return only('below', 'list')
  if (extras.parent !== undefined) return refuse('invalid', 'A list takes either "parent" or "below", not both')
  const ids: string[] = []
  let from: Table | undefined = table
  for (const key of below) {
    if (from === undefined) return refuse('not_there', 'The linked table is not there')
    const link: Field | Refusal = find('field', from.fields, key)
    if (isRefusal(link)) return link
    if (link.kind !== 'link') return refuse('invalid', `${link.name} is not a link to records`)
    ids.push(link.id)
    from = base.tables[link.table]
  }
  return { ...extras, below: ids }
}

/** What a view has of these already and still fits. Each is tried alone, so a broken one does not take the others. */
export function keptExtras(base: Base, table: Table, old: View, input: Parts): Parts {
  const { scale, total, after, progress, workdays, push, critical, baseline, parent, below, cards, place } = old,
    own: Parts[] = [
      { scale },
      { total },
      { after },
      { progress },
      { workdays },
      { push },
      { critical },
      { baseline },
      { cards },
      { place },
    ]
  // Setting one of these two takes the place of the other.
  if (!input.below) own.push({ parent })
  if (!input.parent) own.push(...(below === undefined ? [] : [{ below: [...below] }]))
  return Object.assign(
    {},
    ...own.filter((one) => Object.values(one)[0] !== undefined && !isRefusal(extrasIn(base, table, old.kind, one))),
  ) as Parts
}

/** The same settings with names, as an agent can write them back. */
export function describeExtras(base: Base, table: Table, view: Extras & Pick<View, 'start' | 'end'>) {
  const { scale, workdays, push, critical, cards, below } = view,
    baseline = baselineIn(table, view)?.name,
    named = (['total', 'after', 'progress', 'parent', 'place'] as const).flatMap((part) => {
      const name = table.fields[view[part] ?? '']?.name
      return name === undefined ? [] : [[part, name] as const]
    }),
    link = table.fields[below?.[0] ?? ''],
    next = link?.kind === 'link' ? base.tables[link.table]?.fields[below?.[1] ?? ''] : undefined
  return {
    ...(scale === undefined ? {} : { scale }),
    ...(workdays === undefined ? {} : { workdays }),
    ...(push === undefined ? {} : { push }),
    ...(critical === undefined ? {} : { critical }),
    ...(baseline === undefined ? {} : { baseline }),
    ...(cards === undefined ? {} : { cards }),
    ...Object.fromEntries(named),
    ...(link === undefined ? {} : { below: [link.name, ...(next === undefined ? [] : [next.name])] }),
  }
}
