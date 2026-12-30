/** Forms, and what they ask. */
import { z } from 'zod'
import { asFilter, keepRules, rulesIn } from '../filters.ts'
import { hasOptions, isAsked, isSection } from '../forms.ts'
import {
  type Base,
  canAsk,
  color,
  type Filter,
  type Form,
  fieldsOf,
  fileKinds,
  formId,
  inOrder,
  mostAsked,
  name,
  type Question,
  type Rule,
} from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { find } from '../values.ts'
import { deleting } from './deleting.ts'
import { each, edit, fieldKey, idFor, key, last, ownId, tableIn, tableKey } from './edit.ts'
import { filterIn, filterInput, type Held, heldBy, ruleInput } from './rules.ts'

/** One of two shapes. What is wrong is said for the shape that was meant. */
const either = <One extends z.ZodType, Other extends z.ZodType>(one: One, other: Other, ...marks: readonly string[]) =>
  z.union([one, other], {
    error: ({ input, errors }) =>
      errors[typeof input === 'object' && input !== null && marks.some((mark) => mark in input) ? 1 : 0]
        ?.map(({ path, message }) => (path.length === 0 ? message : `${message} at ${path.join('.')}`))
        .join('. '),
  })
const whenInput = either(
  ruleInput,
  filterInput.refine((filter) => rulesIn(filter).length > 0, { error: 'Needs a rule', abort: true }),
  'rules',
  'groups',
).optional()
const questionInput = z.strictObject({
  field: fieldKey,
  label: z.string().max(300).optional(),
  help: z.string().max(1_000).optional(),
  required: z.boolean().default(false),
  when: whenInput.describe('Ask only when earlier answers pass this: one rule, or {"match": "all", "rules": [...]}'),
  hidden: z
    .boolean()
    .optional()
    .describe('Never shown. Filled only from the address: ?prefill_Source=ad, by the name or ID of the field'),
  options: z.array(key).max(500).optional().describe('choice and choices: the only options to offer. All without it'),
  look: z.enum(['list', 'buttons']).optional().describe('choice and choices: how the options are shown'),
  takes: z.enum(fileKinds).optional().describe('files: what people outside can send. Any kind without it'),
  most: z.int().min(1).max(mostAsked).optional().describe(`files: how many in one answer. ${mostAsked} without it`),
  names: z
    .boolean()
    .optional()
    .describe(
      'link: true lets anyone with the link to the form search the names of the records that the field offers. A link is asked only with it',
    ),
})
const sectionInput = z.strictObject({
  heading: z.string().max(300),
  text: z.string().max(5_000).default(''),
  page: z.boolean().default(false).describe('Starts a new page'),
  when: whenInput.describe(
    'Show it and its questions only when earlier answers pass this. With "page", the whole page',
  ),
})
const formParts = {
  name: name.optional(),
  intro: z.string().max(5_000).optional(),
  thanks: z.string().max(1_000).optional(),
  open: z.boolean().optional().describe('Whether anyone with the link can send it'),
  questions: z
    .array(either(questionInput, sectionInput, 'heading'))
    .max(200)
    .optional()
    .describe(
      'Questions and the headings between them, in order. Without it, every field is asked but links and files',
    ),
  cover: color.nullable().optional().describe('The colour of the top of the form'),
  next: z
    .url({ protocol: /^https$/, error: 'Give an address that starts with https://' })
    .max(2_000)
    .nullable()
    .optional()
    .describe('Where people go after sending, https only'),
  again: z.boolean().optional().describe('Whether to offer sending another answer. It does if left out'),
  limit: z.int().min(1).max(1_000_000).nullable().optional().describe('How many answers it takes in all'),
  closes: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .describe('When it stops taking answers, such as 2026-01-31T18:00:00Z'),
  keeps: z.boolean().optional().describe('Offers people to keep unfinished answers in their own browser'),
}
type FormParts = { readonly [Part in keyof typeof formParts]?: z.output<(typeof formParts)[Part]> }
function formIn(
  base: Base,
  about: Pick<Form, 'id' | 'order' | 'table' | 'name'>,
  input: FormParts,
  held?: Held,
): Form | Refusal {
  const table = base.tables[about.table]
  if (table === undefined) return refuse('not_there', 'The table of this form is not there')
  const asked =
    input.questions ??
    fieldsOf(table)
      // What strangers can send or see beyond text is only asked by name.
      .filter((field) => canAsk(field) && field.kind !== 'files' && field.kind !== 'link')
      .map(({ id }, at) => ({ field: id, required: at === 0 }))
  const seen: string[] = [],
    links: string[] = []
  /** Conditions see only what was asked before them. */
  const conditionIn = (what: string, when: z.input<typeof whenInput>): Pick<Question, 'when'> | Refusal => {
    const rules = when === undefined ? undefined : filterIn(base, table, asFilter(when as Rule | Filter), held)
    if (isRefusal(rules)) return rules
    const all = rulesIn(rules)
    if (all.some((rule) => links.includes(rule.field)))
      return refuse('invalid', `${what} cannot depend on a link, only on other questions`)
    return all.some((rule) => !seen.includes(rule.field))
      ? refuse('invalid', `${what} can only depend on a question before it`)
      : whenOf(rules)
  }
  const questions = each<z.input<typeof questionInput> | z.input<typeof sectionInput>, Item>(asked, (item) => {
    if ('heading' in item) {
      const condition = conditionIn(item.heading || 'The section', item.when)
      return isRefusal(condition)
        ? condition
        : { heading: item.heading, text: item.text ?? '', page: item.page ?? false, ...condition }
    }
    const { field: key, when, options, takes, most, names, ...rest } = item,
      field = find('field', table.fields, key)
    if (isRefusal(field)) return field
    if (!canAsk(field)) return refuse('invalid', `A form cannot ask for ${field.name}`)
    if (seen.includes(field.id)) return refuse('invalid', `The form asks for ${field.name} twice`)
    const condition = conditionIn(field.name, when)
    if (isRefusal(condition)) return condition
    const isFiles = field.kind === 'files',
      isLink = field.kind === 'link'
    if (!isFiles && (takes ?? most) !== undefined) return refuse('invalid', `${field.name} does not hold files`)
    if (!isLink && names !== undefined) return refuse('invalid', `${field.name} is not a link`)
    if (isLink && names !== true)
      return refuse(
        'invalid',
        `${field.name} is a link to ${base.tables[field.table]?.name}. Set "names" to true if anyone with the link to the form may search the names of its records`,
      )
    if ((isFiles || isLink) && rest.hidden === true)
      return refuse('invalid', `${field.name} cannot be hidden, because an address cannot fill it in`)
    if (!hasOptions(field) && (options ?? rest.look) !== undefined)
      return refuse('invalid', `${field.name} has no options to choose from`)
    const offered =
      options === undefined || !hasOptions(field)
        ? undefined
        : each(options, (one) => {
            const option = find('option', field.options, one)
            return isRefusal(option) ? option : option.id
          })
    if (isRefusal(offered)) return offered
    seen.push(field.id)
    if (isLink) links.push(field.id)
    return {
      ...(rest as Pick<Question, 'label' | 'help' | 'hidden' | 'look'>),
      required: rest.required ?? false,
      field: field.id,
      ...condition,
      ...(offered === undefined ? {} : { options: offered }),
      ...(isFiles ? { takes: takes ?? 'any', ...(most === undefined ? {} : { most }) } : {}),
      ...(isLink ? { names: true } : {}),
    }
  })
  if (isRefusal(questions)) return questions
  return {
    ...about,
    name: input.name ?? about.name,
    intro: input.intro ?? '',
    thanks: input.thanks ?? 'Thank you. Your answers are in.',
    open: input.open ?? false,
    questions,
    ...(input.cover ? { cover: input.cover } : {}),
    ...(input.next ? { next: input.next } : {}),
    ...(input.again === undefined ? {} : { again: input.again }),
    ...(input.limit ? { limit: input.limit } : {}),
    ...(input.closes ? { closes: new Date(input.closes).toISOString() } : {}),
    ...(input.keeps === undefined ? {} : { keeps: input.keeps }),
  }
}
type Item = Form['questions'][number]
/** A condition as a question keeps it. One rule is kept as just that. */
function whenOf(filter: Filter | undefined): Pick<Question, 'when'> {
  const [first, ...others] = rulesIn(filter)
  return filter === undefined || first === undefined ? {} : { when: others.length === 0 ? first : filter }
}
/**
 * Questions without what they lost: their field, options that were deleted, and conditions on a question that
 * is gone or now comes later. A condition on a deleted option stays: without it a question nobody was asked
 * would suddenly be asked.
 */
export function mended(base: Base, tableId: string, items: readonly Item[]): readonly Item[] {
  const table = base.tables[tableId],
    seen: string[] = []
  if (table === undefined) return items
  const left = (when: Question['when']) =>
    whenOf(when === undefined ? undefined : keepRules(asFilter(when), (rule) => seen.includes(rule.field)))
  return items.flatMap((item): readonly Item[] => {
    if (isSection(item)) {
      const { when, ...rest } = item
      return [when === undefined ? item : { ...rest, ...left(when) }]
    }
    const field = table.fields[item.field]
    if (field === undefined || !isAsked(field, item)) return []
    const { when, options, look, takes, most, ...rest } = item,
      condition = left(when)
    // Nothing can depend on a link, whose records are not known where the form is filled in.
    if (field.kind !== 'link') seen.push(field.id)
    return [
      {
        ...rest,
        ...condition,
        ...(field.kind !== 'files' || takes === undefined ? {} : { takes, ...(most === undefined ? {} : { most }) }),
        ...(options === undefined || !hasOptions(field)
          ? {}
          : { options: options.filter((id) => field.options.some((option) => option.id === id)) }),
        ...(look === undefined || !hasOptions(field) ? {} : { look }),
      },
    ]
  })
}

export const formEdits = [
  edit(
    {
      name: 'addForm',
      says: 'Make a form that adds a record to a table. Open it to let anyone with the link send it',
      example: { table: 'People', name: 'Get in touch', open: true, questions: [{ field: 'Name', required: true }] },
    },
    { id: ownId, table: tableKey, ...formParts, name },
    (puts, { id: given, table: tableName, ...input }, context) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      const id = idFor(given, formId, 'm_', puts.base.forms, context)
      if (isRefusal(id)) return id
      const form = formIn(
        puts.base,
        { id, table: table.id, name: input.name, order: last(inOrder(puts.base.forms)) },
        input,
      )
      if (isRefusal(form)) return form
      puts.set(`forms/${id}`, form)
      return undefined
    },
  ),
  edit(
    {
      name: 'changeForm',
      says: 'Change a form. What is not named stays as it is',
      example: { form: 'Get in touch', open: false },
    },
    { form: key, ...formParts },
    (puts, { form: formName, ...input }) => {
      const old = find('form', puts.base.forms, formName)
      if (isRefusal(old)) return old
      const questions = mended(puts.base, old.table, old.questions) as unknown as FormParts['questions'],
        held = heldBy(...old.questions.map((item) => (isSection(item) || !item.when ? undefined : asFilter(item.when))))
      const { id, order, table, name } = old,
        form = formIn(puts.base, { id, order, table, name }, { ...old, questions, ...input }, held)
      if (isRefusal(form)) return form
      puts.set(`forms/${old.id}`, form)
      return undefined
    },
  ),
  deleting('form'),
]
