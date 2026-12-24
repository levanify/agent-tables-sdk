import type { RawEdit } from './change.ts'
import { asFilter } from './filters.ts'
import {
  type AiSetting,
  type Base,
  canAsk,
  emptyBase,
  type Field,
  type FieldOf,
  type Form,
  type Question,
  type Row,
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
/** The field as this question asks for it, with only the options it offers. */
export function offered(field: Field, { options }: Question): Field {
  return hasOptions(field) && options !== undefined
    ? { ...field, options: field.options.filter(({ id }) => options.includes(id)) }
    : field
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
      if (field === undefined || !canAsk(field)) return false
      // The description and the prompt are for the people who work in the base.
      const {
        description: _description,
        ai: _ai,
        ...shown
      } = offered(field, item) as Field & { readonly ai?: AiSetting }
      fields[field.id] = shown as Field
      return true
    })
  const { limit: _limit, closes: _closes, ...shown } = form
  return { form: { ...shown, questions }, table: { ...table, fields, records: {}, views: {} } }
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
      if (field === undefined || texts === undefined) return []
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
/** The questions that count with these answers, page by page, and what is wrong with each answer. */
export function asked({ form, table }: OpenForm, answers: Answers) {
  const base: Base = { ...emptyBase, tables: { [table.id]: table } },
    values: Record<string, Value> = {},
    wrong: Record<string, string> = {}
  const row: Row = { id: 'r_form', order: 0, number: 0, at: '', by: '', values }
  const pages: { section?: Section; questions: Asked[]; isEmpty: boolean }[][] = [[{ questions: [], isEmpty: true }]]
  for (const item of form.questions) {
    if (isSection(item)) {
      if (item.page) pages.push([])
      // A heading alone is a text. One that lost all its questions to conditions goes with them.
      pages.at(-1)?.push({ section: item, questions: [], isEmpty: item.heading === '' && item.text === '' })
      continue
    }
    const block = pages.at(-1)?.at(-1),
      field = table.fields[item.field]
    if (block !== undefined && block.questions.length === 0) block.isEmpty = true
    if (field === undefined || (item.when !== undefined && !passesAll(base, table, row, asFilter(item.when)))) continue
    // Nobody can answer a choice that has no options left.
    if (hasOptions(field) && field.options.length === 0) continue
    const value = valueIn(base, field, answers[field.id] ?? null)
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
