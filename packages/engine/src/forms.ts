import { Schema } from 'effect'
import type { RawEdit } from './change.ts'
import { filesIn, isPicture } from './files.ts'
import { asFilter } from './filters.ts'
import {
  type AiSetting,
  type Base,
  canAsk,
  emptyBase,
  type Field,
  type FieldOf,
  type Form,
  mostAsked,
  type Question,
  type Row,
  recordId,
  type Section,
  type Table,
  type Value,
} from './model.ts'
import { passesAll } from './query.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import type { Json } from './tree.ts'
import { find, valueIn } from './values.ts'

export type Answers = Readonly<Record<string, Json>>
type Item = Form['questions'][number]
export const isSection = (item: Item): item is Section => 'heading' in item
export const hasOptions = (field: Field): field is FieldOf<'choice' | 'choices'> =>
  field.kind === 'choice' || field.kind === 'choices'
/**
 * Whether the form really asks this. Taking files from strangers and showing them the names of records are
 * said on the question itself, so a field that comes to hold files later is not asked by accident.
 */
export const isAsked = (field: Field, { takes, names }: Question): boolean =>
  canAsk(field) && (field.kind !== 'files' || takes !== undefined) && (field.kind !== 'link' || names === true)
/**
 * The field as people outside see it: with only the options it offers, and nothing that is for the people who
 * work in the base, such as its description, what it starts with, and where a link goes.
 */
export function offered(field: Field, { options }: Question): Field {
  const { description: _description, ...rest } = field,
    { default: _default, ...shown } = rest as Field & { readonly default?: Value | undefined }
  if (shown.kind === 'link') {
    const { filter: _filter, ...link } = shown
    return { ...link, table: 't_hidden', mirror: 'f_hidden', holds: true }
  }
  return hasOptions(shown) && options !== undefined
    ? { ...shown, options: shown.options.filter(({ id }) => options.includes(id)) }
    : shown
}

/** What somebody outside gets to see: the questions and their fields, and no records. */
export interface OpenForm {
  readonly form: Form
  readonly table: Table
}
export function openForm(base: Base, id: string): OpenForm | Refusal {
  const form = base.forms[id],
    table = form === undefined ? undefined : base.tables[form.table]
  if (form === undefined || table === undefined || !form.open)
    return refuse('not_there', 'This form is closed, or the link is wrong')
  const fields: Record<string, Field> = {},
    questions = form.questions.filter((item) => {
      const field = isSection(item) ? undefined : table.fields[item.field]
      if (isSection(item)) return true
      if (field === undefined || !isAsked(field, item)) return false
      // The description and the prompt are for the people who work in the base.
      const {
        description: _description,
        ai: _ai,
        ...shown
      } = offered(field, item) as Field & { readonly ai?: AiSetting }
      fields[field.id] = shown as Field
      return true
    })
  const { limit: _limit, closes: _closes, ...shown } = form,
    { id: tableId, order } = table
  return {
    form: { ...shown, questions },
    table: { id: tableId, name: form.name, order, fields, records: {}, views: {} },
  }
}
/** Why a form that is open takes no more answers, given how many it had. */
export function endOf(form: Pick<Form, 'limit' | 'closes'>, answers: number, now: string): Refusal | undefined {
  if (form.closes !== undefined && Date.parse(now) >= Date.parse(form.closes))
    return refuse('not_there', `This form closed on ${form.closes.slice(0, 10)}`)
  return form.limit !== undefined && answers >= form.limit
    ? refuse('not_there', 'This form has all the answers it takes')
    : undefined
}
/** Answers that the address brings along, such as ?prefill_Name=Ada. What does not fit is left out. */
export function prefilled({ form, table }: OpenForm, address: Iterable<readonly [string, string]>): Answers {
  const given = new Map<string, string[]>()
  for (const [key, text] of address) {
    const name = /^prefill_(.+)$/i.exec(key)?.[1],
      field = name === undefined ? undefined : find('field', table.fields, name)
    if (field === undefined || isRefusal(field)) continue
    given.set(field.id, [...(given.get(field.id) ?? []), text])
  }
  const base: Base = { ...emptyBase, tables: { [table.id]: table } }
  return Object.fromEntries(
    form.questions.flatMap((item) => {
      const field = isSection(item) ? undefined : table.fields[item.field],
        texts = given.get(field?.id ?? '')
      // Files and records cannot come from an address.
      if (field === undefined || texts === undefined || field.kind === 'files' || field.kind === 'link') return []
      const value = valueIn(base, field, field.kind === 'choices' && texts.length > 1 ? texts : (texts.at(-1) ?? ''))
      return value === null || isRefusal(value) ? [] : [[field.id, value]]
    }),
  )
}
export interface Asked {
  readonly question: Question
  readonly field: Field
}
/** A heading with the questions under it. The first ones may have no heading. */
export interface Block {
  readonly section?: Section
  readonly questions: readonly Asked[]
}
const mostLinked = 50
/** An answer as the field keeps it, or what is wrong with it. Null is blank. */
function answerIn(
  base: Base,
  field: Field,
  { most = mostAsked, takes }: Question,
  given: Json,
): Value | null | Refusal {
  const no = (message: string) => refuse('invalid', message)
  if (field.kind === 'link') {
    // Which records there are is not known out here. Whoever has them checks that these are among those offered.
    if (given === null) return null
    if (!Array.isArray(given) || !given.every((id) => Schema.is(recordId)(id))) return no('Choose from the list')
    const ids = [...new Set(given as readonly string[])]
    if (ids.length > 1 && field.single === true) return no('Choose only one')
    return ids.length > mostLinked ? no(`Choose at most ${mostLinked}`) : ids.length === 0 ? null : ids
  }
  const value = valueIn(base, field, given)
  if (field.kind !== 'files' || value === null || isRefusal(value)) return value
  const files = filesIn(value),
    wrong = files.find((file) =>
      takes === 'pictures' ? !isPicture(file) : takes === 'pdf' && file.type !== 'application/pdf',
    )
  if (files.length > most) return no(most === 1 ? 'Send only one file' : `Send at most ${most} files`)
  return wrong === undefined ? value : no(`${wrong.name} is not a ${takes === 'pdf' ? 'PDF' : 'picture'}`)
}
/** The questions that count with these answers, page by page, and what is wrong with each answer. */
export function asked({ form, table }: OpenForm, answers: Answers) {
  const base: Base = { ...emptyBase, tables: { [table.id]: table } },
    values: Record<string, Value> = {},
    wrong: Record<string, string> = {}
  const row: Row = { id: 'r_form', order: 0, number: 0, at: '', by: '', values }
  const pages: { section?: Section; questions: Asked[]; isEmpty: boolean }[][] = [[{ questions: [], isEmpty: true }]]
  const passes = ({ when }: Item) => when === undefined || passesAll(base, table, row, asFilter(when))
  let isPageOff = false,
    isOff = false
  for (const item of form.questions) {
    if (isSection(item)) {
      const holds = passes(item)
      if (item.page) {
        pages.push([])
        isPageOff = !holds
      }
      isOff = isPageOff || !holds
      // A heading alone is a text. One that lost all its questions to conditions goes with them.
      pages.at(-1)?.push({ section: item, questions: [], isEmpty: isOff || (item.heading === '' && item.text === '') })
      continue
    }
    if (isOff) continue
    const block = pages.at(-1)?.at(-1),
      field = table.fields[item.field]
    if (block !== undefined && block.questions.length === 0) block.isEmpty = true
    if (field === undefined || !passes(item)) continue
    // Nobody can answer a choice that has no options left.
    if (hasOptions(field) && field.options.length === 0) continue
    const value = answerIn(base, field, item, answers[field.id] ?? null)
    if (!isRefusal(value) && value !== null) values[field.id] = value
    if (item.hidden === true) continue
    block?.questions.push({ question: item, field })
    if (isRefusal(value)) wrong[field.id] = value.message
    else if (value === null && item.required) wrong[field.id] = 'This one is needed'
  }
  const shown: readonly (readonly Block[])[] = pages
    .map((blocks) => blocks.filter(({ questions, isEmpty }) => questions.length > 0 || !isEmpty))
    .filter((blocks) => blocks.length > 0)
  return { pages: shown, questions: shown.flatMap((page) => page.flatMap(({ questions }) => questions)), values, wrong }
}
export function submission(open: OpenForm, answers: Answers): RawEdit | Refusal {
  const { values, wrong } = asked(open, answers),
    [first] = Object.entries(wrong)
  if (first !== undefined) return refuse('invalid', `${open.table.fields[first[0]]?.name}: ${first[1]}`)
  if (Object.keys(values).length === 0) return refuse('invalid', 'Answer at least one question')
  return { edit: 'addRecords', table: open.table.id, records: [{ values }] }
}
