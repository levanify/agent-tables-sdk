import type { RawEdit } from './change.ts'
import { type Base, emptyBase, type Field, type Form, type Row, type Table, type Value } from './model.ts'
import { passes } from './query.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import type { Json } from './tree.ts'
import { valueIn } from './values.ts'

export type Answers = Readonly<Record<string, Json>>
type Question = Form['questions'][number]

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
  const questions = form.questions.filter(({ field }) => table.fields[field] !== undefined),
    fields = Object.fromEntries(
      questions.flatMap(({ field }) => {
        const one = table.fields[field]
        return one === undefined ? [] : [[field, one] as const]
      }),
    )
  return { form: { ...form, questions }, table: { ...table, fields, records: {}, views: {} } }
}
/** The questions that count with these answers, and what is wrong with each answer. */
export function asked({ form, table }: OpenForm, answers: Answers) {
  const base: Base = { ...emptyBase, tables: { [table.id]: table } },
    values: Record<string, Value> = {},
    wrong: Record<string, string> = {}
  const row: Row = { id: 'r_form', order: 0, number: 0, at: '', by: '', values }
  const questions: { readonly question: Question; readonly field: Field }[] = []
  for (const question of form.questions) {
    const field = table.fields[question.field]
    if (field === undefined || (question.when !== undefined && !passes(base, table, row, question.when))) continue
    questions.push({ question, field })
    const value = valueIn(base, field, answers[field.id] ?? null)
    if (isRefusal(value)) wrong[field.id] = value.message
    else if (value !== null) values[field.id] = value
    else if (question.required) wrong[field.id] = 'This one is needed'
  }
  return { questions, values, wrong }
}
export function submission(open: OpenForm, answers: Answers): RawEdit | Refusal {
  const { values, wrong } = asked(open, answers),
    [first] = Object.entries(wrong)
  if (first !== undefined) return refuse('invalid', `${open.table.fields[first[0]]?.name}: ${first[1]}`)
  if (Object.keys(values).length === 0) return refuse('invalid', 'Answer at least one question')
  return { edit: 'addRecords', table: open.table.id, records: [{ values }] }
}
