import { Schema } from 'effect'
import {
  type Base,
  type ButtonWidget,
  canAsk,
  color,
  type Deed,
  type Field,
  type FormWidget,
  fieldsOf,
  isWorkedOut,
  type ReviewWidget,
  type Table,
  type Value,
  type Widget,
} from '../model.ts'
import { canFill, linkBetween, needsRecord, tableOf } from '../pages.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { byTag, list, text, trimmedText, urlOf, withDefault } from '../schema.ts'
import type { Json } from '../tree.ts'
import { find, valueIn } from '../values.ts'
import { each, fieldKey, key, tableIn, tableKey, values } from './edit.ts'
import { dayAsked } from './keeping.ts'

const written = values.annotate({
  description:
    'Field names or IDs, each with its value. "today" and "today+7" stand for the day it is pressed, "me" for who presses it, and null makes the field blank',
})
/** The settings of the widgets that a team works with. */
export const pageParts = {
  fields: Schema.optional(
    list(
      Schema.Union([
        fieldKey,
        Schema.Struct({
          field: fieldKey,
          edits: Schema.optional(Schema.Boolean).annotate({ description: 'review: whether it can be changed there' }),
          required: Schema.optional(Schema.Boolean).annotate({ description: 'form: whether it has to be answered' }),
          label: Schema.optional(text(300)).annotate({ description: 'form: what is asked instead of its name' }),
        }),
      ]),
      100,
    ),
  ).annotate({
    description:
      'list, review and form: the fields, each by name or as {"field": …} with settings. The first few without it',
  }),
  buttons: Schema.optional(
    list(
      Schema.Struct({ label: trimmedText(60, 1), color: Schema.optional(Schema.NullOr(color)), values: written }),
      10,
    ),
  ).annotate({
    description:
      'review: each sets fields of the chosen record, such as Approve. Once that takes the record off the list, the next one comes up',
  }),
  comments: Schema.optional(Schema.Boolean).annotate({
    description: 'review: shows the comments of the chosen record',
  }),
  values: Schema.optional(written).annotate({ description: 'form: what every record gets besides the answers' }),
  button: Schema.optional(Schema.NullOr(trimmedText(60, 1))).annotate({ description: 'form: what its button says' }),
  color: Schema.optional(Schema.NullOr(color)).annotate({ description: 'header: its color' }),
  does: Schema.optional(
    byTag('kind', [
      Schema.Struct({
        kind: Schema.Literal('run'),
        workflow: key.annotate({ description: 'A workflow with "when": "pressed"' }),
      }),
      Schema.Struct({
        kind: Schema.Literal('open'),
        address: urlOf(/^https?$/, 'Give an address that starts with https://').check(Schema.isMaxCodePoints(2_000)),
      }),
      Schema.Struct({ kind: Schema.Literal('page'), page: key.annotate({ description: 'The ID or name of a page' }) }),
      Schema.Struct({ kind: Schema.Literal('add'), table: tableKey, values: written.pipe(withDefault({})) }),
    ]),
  ).annotate({ description: 'button: what it does. It runs a workflow, opens an address or a page, or adds a record' }),
  follows: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        widget: key.annotate({ description: 'The ID or title of a review on the same page' }),
        link: Schema.optional(Schema.NullOr(fieldKey)).annotate({
          description: 'The link of the table of this widget to the table of the review. The first one without it',
        }),
      }),
    ),
  ).annotate({
    description:
      'Keeps to the record that is chosen in a review: a chart, list or review shows only what is linked to it, what a form or an add button adds is linked to it, and a run button runs for it',
  }),
}
export type PageInput = {
  readonly [Part in keyof typeof pageParts]?: (typeof pageParts)[Part]['Type'] | undefined
} & {
  readonly text?: string | undefined
}
const both = ['fields', 'follows'] as const
export const partsOfPage = {
  header: ['text', 'color'],
  button: ['text', 'does', 'follows'],
  review: [...both, 'sorts', 'buttons', 'comments'],
  form: [...both, 'values', 'button'],
} as const
export type PageKind = keyof typeof partsOfPage
type FieldInput = NonNullable<PageInput['fields']>[number]

const mostAtFirst = 8
/** Fields that are named, each with only the settings that fit the widget. */
export function namedFields(table: Table, inputs: readonly FieldInput[], kind: string, fits: readonly string[]) {
  const fields = each(inputs, (input) => {
    const { field: key, ...settings } = typeof input === 'string' ? { field: input } : input,
      strange = Object.keys(settings).find((part) => !fits.includes(part)),
      field = find('field', table.fields, key)
    if (strange !== undefined) return refuse('invalid', `The fields of a ${kind} have no "${strange}"`)
    return isRefusal(field) ? field : { ...settings, field }
  })
  if (isRefusal(fields)) return fields
  const twice = fields.find(({ field }, at) => fields.findIndex((one) => one.field === field) !== at)
  return twice === undefined ? fields : refuse('invalid', `${twice.field.name} is there twice`)
}

/** Values as a page keeps them: IDs for names, words such as "me" as they are, and blanks as an empty text. */
function writtenIn(
  base: Base,
  table: Table,
  given: Readonly<Record<string, Json>>,
): Readonly<Record<string, Value>> | Refusal {
  const kept: Record<string, Value> = {}
  for (const [name, input] of Object.entries(given)) {
    const field = find('field', table.fields, name)
    if (isRefusal(field)) return field
    if (field.kind === 'files') return refuse('invalid', `${field.name} holds files, which a page cannot set`)
    const value = wordIn(field, input) ?? valueIn(base, field, input)
    if (isRefusal(value)) return value
    kept[field.id] = value ?? (field.kind === 'checkbox' ? false : '')
  }
  return kept
}
function wordIn(field: Field, input: Json): Value | undefined {
  if (field.kind === 'date') return dayAsked(input)
  const isMe = input === 'me' || (Array.isArray(input) && input.length === 1 && input[0] === 'me')
  return field.kind === 'person' && isMe ? ['me'] : undefined
}

type About = Pick<Widget, 'id' | 'title' | 'wide' | 'place'>
export function reviewIn(
  base: Base,
  table: Table,
  about: About,
  input: PageInput,
  rest: Pick<ReviewWidget, 'filter' | 'sorts'>,
): ReviewWidget | Refusal {
  const fields =
    input.fields === undefined
      ? fieldsOf(table)
          .slice(0, mostAtFirst)
          .map((field) => ({ field, edits: false }))
      : namedFields(table, input.fields, 'review', ['edits'])
  if (isRefusal(fields)) return fields
  const wrong = fields.find((one) => one.edits === true && !canFill(one.field))
  if (wrong !== undefined)
    return refuse('invalid', `${wrong.field.name} cannot be changed in a review. Leave out "edits" to show it`)
  const buttons = each(input.buttons ?? [], ({ label, color, values }) => {
    const kept = writtenIn(base, table, values)
    if (isRefusal(kept)) return kept
    if (Object.keys(kept).length === 0) return refuse('invalid', `The button "${label}" needs values to set`)
    return { label, ...(color ? { color } : {}), values: kept }
  })
  if (isRefusal(buttons)) return buttons
  return {
    ...about,
    kind: 'review',
    table: table.id,
    ...rest,
    fields: fields.map(({ field, edits }) => ({ field: field.id, edits: edits === true })),
    ...(buttons.length === 0 ? {} : { buttons }),
    ...(input.comments === undefined ? {} : { comments: input.comments }),
  }
}
export function formWidgetIn(base: Base, table: Table, about: About, input: PageInput): FormWidget | Refusal {
  const fields =
    input.fields === undefined
      ? fieldsOf(table)
          .filter(canAsk)
          .slice(0, mostAtFirst)
          .map((field, at) => ({ field, required: at === 0, label: undefined }))
      : namedFields(table, input.fields, 'form', ['required', 'label'])
  if (isRefusal(fields)) return fields
  if (fields.length === 0) return refuse('invalid', 'A form needs a field to ask for')
  const wrong = fields.find(({ field }) => isWorkedOut(field))
  if (wrong !== undefined) return refuse('invalid', `A form on a page cannot ask for ${wrong.field.name}`)
  const values = writtenIn(base, table, input.values ?? {})
  if (isRefusal(values)) return values
  return {
    ...about,
    kind: 'form',
    table: table.id,
    fields: fields.map(({ field, required, label }) => ({
      field: field.id,
      required: required === true,
      ...(label === undefined || label.trim() === '' ? {} : { label: label.trim() }),
    })),
    ...(Object.keys(values).length === 0 ? {} : { values }),
    ...(input.button ? { button: input.button } : {}),
  }
}
export function buttonIn(base: Base, about: About, { does, text, follows }: PageInput): ButtonWidget | Refusal {
  if (about.title.trim() === '') return refuse('invalid', 'A button needs a title, which is what it says')
  if (does === undefined) return refuse('invalid', `"${about.title}" needs to know what it does. Give it a "does"`)
  const deed = deedIn(base, does),
    workflow = 'workflow' in deed ? base.workflows[deed.workflow] : undefined
  if (workflow !== undefined && !follows && needsRecord(workflow))
    return refuse('invalid', `${workflow.name} works on a record, so "${about.title}" has to follow a review`)
  return isRefusal(deed) ? deed : { ...about, kind: 'button', ...(text ? { text } : {}), does: deed }
}
function deedIn(base: Base, does: NonNullable<PageInput['does']>): Deed | Refusal {
  switch (does.kind) {
    case 'open':
      return does
    case 'page': {
      const page = find('page', base.dashboards, does.page)
      return isRefusal(page) ? page : { kind: 'page', page: page.id }
    }
    case 'run': {
      const workflow = find('workflow', base.workflows, does.workflow)
      if (isRefusal(workflow)) return workflow
      return workflow.when === 'pressed'
        ? { kind: 'run', workflow: workflow.id }
        : refuse('invalid', `${workflow.name} runs by itself. A button runs a workflow with "when": "pressed"`)
    }
    case 'add': {
      const table = tableIn(base, does.table)
      if (isRefusal(table)) return table
      const values = writtenIn(base, table, does.values)
      return isRefusal(values) ? values : { kind: 'add', table: table.id, values }
    }
  }
}

/** Which table the link of a widget is in, and what the widget needs from the review it follows. */
function linkIn(base: Base, widget: Widget, review: ReviewWidget, given: string | null | undefined) {
  if (widget.kind === 'button' && widget.does.kind !== 'add') {
    if (widget.does.kind !== 'run') return refuse('invalid', `"${widget.title}" does nothing with a record to follow`)
    const workflow = base.workflows[widget.does.workflow]
    return workflow?.table === review.table
      ? undefined
      : refuse('invalid', `${workflow?.name} works on another table than the records "${widget.title}" follows`)
  }
  const table = base.tables[tableOf(widget)]
  if (table === undefined) return refuse('not_there', 'The table of this widget is not there')
  const adds = widget.kind === 'form' || widget.kind === 'button'
  if (given === undefined || given === null) {
    if (table.id === review.table && !adds) return undefined
    const link = linkBetween(table, review.table)
    return (
      link?.id ??
      refuse('invalid', `${table.name} has no link to ${base.tables[review.table]?.name}, so nothing can follow it`)
    )
  }
  const link = find('field', table.fields, given)
  if (isRefusal(link)) return link
  return link.kind === 'link' && link.table === review.table
    ? link.id
    : refuse('invalid', `${link.name} does not link to ${base.tables[review.table]?.name}`)
}
/** The widgets with what each of them follows, once all of them are known. */
export function withFollows(
  base: Base,
  widgets: readonly Widget[],
  wanted: ReadonlyMap<string, NonNullable<PageInput['follows']>>,
): readonly Widget[] | Refusal {
  const reviews = widgets.flatMap((one) => (one.kind === 'review' ? [{ ...one, name: one.title }] : []))
  const all = each(widgets, (widget): Widget | Refusal => {
    const follows = wanted.get(widget.id)
    if (follows === undefined) return widget
    const review = find('review', reviews, follows.widget)
    if (isRefusal(review)) return review
    const link = linkIn(base, widget, review, follows.link)
    if (isRefusal(link)) return link
    return { ...widget, follows: { widget: review.id, ...(link === undefined ? {} : { link }) } } as Widget
  })
  if (isRefusal(all)) return all
  const next = new Map(all.map((one) => [one.id, 'follows' in one ? one.follows?.widget : undefined]))
  for (const { id } of all) {
    const seen = [id]
    for (let at = next.get(id); at !== undefined; at = next.get(at)) {
      if (seen.includes(at)) return refuse('invalid', 'Reviews cannot follow each other in a circle')
      seen.push(at)
    }
  }
  return all
}
