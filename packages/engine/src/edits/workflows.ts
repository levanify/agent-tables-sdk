import { explain } from '@agent-kit/product/effect/schema'
import { Result, Schema } from 'effect'
import { appProblem, apps } from '../apps.ts'
import { dayOf } from '../days.ts'
import { rulesIn } from '../filters.ts'
import { afterStep, allSteps, hasRecord, isMixed, mixedIn, type Scope, scopeOf, sourceIn } from '../mixed.ts'
import {
  appNames,
  type Base,
  type Filter,
  inOrder,
  isWorkedOut,
  methods,
  name,
  type PlainStep,
  type Schedule,
  type Step,
  schedule,
  stepId,
  stepLevels,
  type Table,
  takesFrom,
  value,
  type Workflow,
  type Written,
  whens,
  workflowId,
} from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { isZone, nextAfter } from '../schedule.ts'
import { byTag, email, list, recordOf, strictly, telling, text, trimmed, urlOf, whole, withDefault } from '../schema.ts'
import { find, valueIn } from '../values.ts'
import { deleting } from './deleting.ts'
import { type Context, each, edit, fieldKey, idFor, key, last, ownId, tableIn, tableKey } from './edit.ts'
import { filterIn, filterInput, type Held, idOf, sortInput, sortsIn } from './rules.ts'

const mostWorkflows = 100,
  mostSteps = 50
const id = ownId.annotate({ description: 'Your own ID for this step, s_..., so that later steps can use its records' })
const of = Schema.optional(text(62)).annotate({
  description: 'The ID of an earlier find or add step. Without it, the record that set this off',
})
const places =
  '{Name} is a field of the record that set this off, {record} its ID, {s_x.Name} a field of the records of step s_x, ' +
  '{s_x} how many those are, {s_x.output.total} a part of what the script s_x gave, {hook.customer.email} a part of the JSON of a webhook, {comment.text} and {comment.by} the comment'
const mixed = (most: number, least = 0) =>
  text(most, least).annotate({ description: `Text that may hold values. ${places}` })
const writtenInput = Schema.Union([
  Schema.Struct({ value: Schema.Json }),
  Schema.Struct({ from: fieldKey, of }),
  Schema.Struct({ record: Schema.Literal(true), of }),
  Schema.Struct({ text: mixed(10_000) }),
  value,
]).annotate({
  description: `A value, text such as "Call {Name}", {"from": field} to copy a field as it is, or {"record": true} to link to the record that set this off. ${places}`,
})
const writesInput = Schema.Record(Schema.String, writtenInput)
const plainInputs = [
  Schema.Struct({ id, kind: Schema.Literal('set'), values: writesInput }),
  Schema.Struct({ id, kind: Schema.Literal('add'), table: tableKey, values: writesInput }),
  Schema.Struct({
    id,
    kind: Schema.Literal('send'),
    url: urlOf(/^https?$/)
      .check(Schema.isMaxCodePoints(2_000))
      .annotate({ description: 'Values can be in it after the host' }),
    method: Schema.optional(Schema.Literals(methods)).annotate({ description: 'POST if left out' }),
    headers: Schema.optional(Schema.Record(Schema.String, text(2_000))).annotate({
      description: 'Everybody who can open the base sees these. Keys and passwords go in with set_secret_header',
    }),
    body: Schema.optional(mixed(20_000)).annotate({
      description: `JSON, or other text with a Content-Type of its own. Without it, the whole record is sent. "{Deal}" alone in quotes stays a number. ${places}`,
    }),
  }),
  Schema.Struct({
    id,
    kind: Schema.Literal('find'),
    table: tableKey,
    filter: Schema.optional(Schema.NullOr(filterInput)),
    equals: Schema.optional(writesInput).annotate({
      description: 'Fields that have to hold a value from the trigger or an earlier step. A blank value finds nothing',
    }),
    sorts: Schema.optional(list(sortInput, 10)),
    limit: whole(1, 1_000).pipe(withDefault(100)),
  }),
  Schema.Struct({
    id,
    kind: Schema.Literal('change'),
    of,
    link: Schema.optional(Schema.NullOr(fieldKey)).annotate({
      description: 'Change the records this link field leads to instead',
    }),
    values: writesInput,
  }),
  Schema.Struct({ id, kind: Schema.Literal('delete'), of }),
  Schema.Struct({ id, kind: Schema.Literal('comment'), of, text: mixed(10_000, 1) }),
  Schema.Struct({
    id,
    kind: Schema.Literal('email'),
    to: mixed(2_000).annotate({
      description: `Addresses with commas in between. An email field gives its address and a person field that of the person. Everybody gets an email of their own. ${places}`,
    }),
    subject: mixed(300),
    text: mixed(20_000).annotate({ description: 'Plain text' }),
  }),
  Schema.Struct({
    id,
    kind: Schema.Literal('app'),
    app: Schema.Literals(appNames),
    connection: trimmed
      .check(Schema.isMinCodePoints(1, { message: 'Choose a connection' }), Schema.isMaxCodePoints(100))
      .annotate({
        description: 'The name of a connection, from list_connections',
      }),
    fields: recordOf(text(60), mixed(20_000)).annotate({
      description: `What the service gets: ${appNames.map((app) => `${app}: ${apps[app].fields.map(({ key, needed }) => (needed === true ? key : `${key}?`)).join(', ')}`).join('. ')}`,
    }),
  }),
  Schema.Struct({
    id,
    kind: Schema.Literal('script'),
    input: recordOf(
      Schema.String.check(Schema.isPattern(/^[A-Za-z_]\w{0,59}$/, { message: 'Name it with letters, digits and _' })),
      mixed(10_000),
    )
      .pipe(withDefault({}))
      .annotate({ description: 'Values for the script. "{Deal}" alone stays a number' }),
    code: text(20_000, 1).annotate({
      description:
        'JavaScript. It reads input.name and sets output, such as output = { total: input.deal * 2 }. It runs once for each record, for at most a second, and reaches no network, files or records',
    }),
  }),
] as const
type PlainInput = (typeof plainInputs)[number]['Type']
type FilterGiven = typeof filterInput.Type | null | undefined
type StepInput =
  | PlainInput
  | {
      readonly id?: string | undefined
      readonly kind: 'if'
      readonly of?: string | undefined
      readonly filter?: FilterGiven
      readonly text?: string | null | undefined
      readonly is?: string | null | undefined
      readonly yes: readonly StepInput[]
      readonly no: readonly StepInput[]
    }
  | {
      readonly id?: string | undefined
      readonly kind: 'repeat'
      readonly of: string
      readonly steps: readonly StepInput[]
    }
const stepInputWith = (inside: Schema.Codec<StepInput, unknown>): Schema.Codec<StepInput, unknown> => {
  const branch = list(inside, 20)
  return byTag('kind', [
    ...plainInputs,
    Schema.Struct({
      id,
      kind: Schema.Literal('if'),
      of,
      filter: Schema.optional(Schema.NullOr(filterInput)).annotate({
        description: 'Whether the record, or any record of the step in "of", passes',
      }),
      text: Schema.optional(Schema.NullOr(mixed(2_000))).annotate({
        description: 'Compared with "is", such as {hook.type}',
      }),
      is: Schema.optional(Schema.NullOr(mixed(2_000))),
      yes: branch.pipe(withDefault([])),
      no: branch.pipe(withDefault([])),
    }),
    Schema.Struct({
      id,
      kind: Schema.Literal('repeat'),
      of: text(62).annotate({ description: 'The ID of an earlier find step' }),
      steps: branch,
    }),
  ])
}
/** Named, so that the description for agents has each level once and not once for every place it can stand in. */
const innermost = byTag('kind', plainInputs).pipe(
  telling(() => `This is no step that can stand here. "if" and "repeat" go into each other at most ${stepLevels} deep`),
  Schema.annotate({ identifier: 'PlainStep' }),
)
const stepInput = stepInputWith(
  stepInputWith(stepInputWith(innermost).annotate({ identifier: 'StepInTwo' })).annotate({ identifier: 'StepInOne' }),
)

const workflowParts = {
  name: Schema.optional(name),
  on: Schema.optional(Schema.Boolean),
  when: Schema.optional(Schema.Literals(whens)).annotate({
    description:
      'added: a record is new. matches: a record comes to pass the filter. changed: a record is changed. submitted: a form is sent. commented: somebody comments on a record. pressed: somebody runs it by hand on records. schedule: at set times, without a record. webhook: JSON comes in at an address, without a record',
  }),
  filter: Schema.optional(Schema.NullOr(filterInput)).annotate({
    description: 'Which records it is for. Not for schedule and webhook',
  }),
  fields: Schema.optional(Schema.NullOr(list(fieldKey, 200))).annotate({
    description: 'changed: only when one of these fields is',
  }),
  schedule: Schema.optional(Schema.NullOr(schedule)).annotate({
    description:
      'schedule: when it runs, such as {"every": "week", "on": ["mon"], "at": "09:00", "zone": "Europe/Paris"}. Day 31 is the last day of any month',
  }),
  steps: Schema.optional(list(stepInput, 20)).annotate({
    description:
      'set: write fields of the record. add: make a record. find: find records for later steps. change: write fields of found or linked records. delete: delete them. comment: comment on them. send: send to an address. email: send an email. app: post to Slack, Teams, Discord or Google Chat, or make an issue in Jira, GitHub or Linear, or a page in Notion. script: work something out in JavaScript. if: steps for yes and for no. repeat: steps for each found record. "if" and "repeat" can hold each other, up to three levels in all',
  }),
}
type WorkflowParts = { readonly [Part in keyof typeof workflowParts]?: (typeof workflowParts)[Part]['Type'] }

function writesIn(
  base: Base,
  scope: Scope,
  target: Table,
  given: typeof writesInput.Type,
): Readonly<Record<string, Written>> | Refusal {
  const writes: Record<string, Written> = {}
  for (const [key, input] of Object.entries(given)) {
    const field = find('field', target.fields, key)
    if (isRefusal(field)) return field
    if (isWorkedOut(field)) return refuse('invalid', `${field.name} is worked out by itself and cannot be written`)
    const given = typeof input === 'string' && isMixed(input) ? { text: input } : input
    if (typeof given === 'object' && 'text' in given) {
      const text = mixedIn(scope, given.text)
      if (isRefusal(text)) return refuse(text.refused, `${field.name}: ${text.message}`)
      writes[field.id] = { text }
    } else if (typeof given === 'object' && ('from' in given || 'record' in given)) {
      const source = sourceIn(scope, given.of),
        step = given.of === undefined ? {} : { of: given.of }
      if (isRefusal(source)) return source
      if ('from' in given) {
        const from = idOf(source)(given.from)
        if (isRefusal(from)) return from
        writes[field.id] = { from, ...step }
      } else {
        if (field.kind !== 'link' || field.table !== source.id)
          return refuse('invalid', `${field.name} does not link to ${source.name}`)
        writes[field.id] = { record: true, ...step }
      }
    } else {
      const wanted = typeof given === 'object' && 'value' in given ? given.value : (given as typeof value.Type)
      const day = dayOf(wanted)
      const read = day !== undefined && field.kind === 'date' ? String(wanted) : valueIn(base, field, wanted)
      if (isRefusal(read)) return read
      writes[field.id] = { value: read ?? '' }
    }
  }
  return writes
}

/** The server sets these itself. */
const ownHeaders =
  /^(host|connection|content-length|transfer-encoding|te|trailer|upgrade|keep-alive|expect|idempotency-key)$/i
const secretHeaders = /auth|cookie|key|token|secret|passw|signature|credential/i
export const headerName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/, { message: 'This cannot be the name of a header' }),
  Schema.makeFilter<string>((name) => !ownHeaders.test(name), { message: 'The server sets this header itself' }),
)
const asHeader = strictly(headerName)
function sendIn(scope: Scope, step: PlainInput & { readonly kind: 'send' }): PlainStep | Refusal {
  const url = mixedIn(scope, step.url)
  if (isRefusal(url)) return url
  if (/^https?:\/\/[^/?#]*\{/i.test(url)) return refuse('invalid', 'Write out the host. Values can only come after it')
  if (new URL(step.url).username !== '' || new URL(step.url).password !== '')
    return refuse(
      'invalid',
      'Everybody who can open the base would see the password in this address. Use a secret header',
    )
  const headers: Record<string, string> = {}
  for (const [name, given] of Object.entries(step.headers ?? {})) {
    const read = asHeader(name),
      text = mixedIn(scope, given)
    if (Result.isFailure(read)) return refuse('invalid', `${name}: ${explain(read.failure)[0]?.message}`)
    if (secretHeaders.test(name))
      return refuse('invalid', `Everybody who can open the base would see ${name}. Add it as a secret header instead`)
    if (isRefusal(text)) return text
    headers[name] = text
  }
  if (Object.keys(headers).length > 20) return refuse('too_large', 'A step sends at most 20 headers')
  const body = step.body === undefined || step.body.trim() === '' ? undefined : mixedIn(scope, step.body)
  if (isRefusal(body)) return body
  if (body !== undefined) {
    if (step.method === 'GET') return refuse('invalid', 'GET sends no body')
    if (isJson(headers) && !parses(body))
      return refuse('invalid', 'The body is not JSON. Put values in quotes, such as {"name": "{Name}"}')
  }
  const { headers: _headers, body: _body, ...rest } = step
  return {
    ...rest,
    url,
    ...(Object.keys(headers).length === 0 ? {} : { headers }),
    ...(body === undefined ? {} : { body }),
  }
}
/** Whether a step sends JSON: it does, unless its headers say something else. */
export function isJson(headers: Readonly<Record<string, string>> = {}): boolean {
  const type = Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1]
  return type === undefined || /[/+]json\b/i.test(type)
}
function parses(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
/**
 * Options and records that are gone by now may stay in the rules. A rule about a gone field has to be taken out
 * by hand: without it, a step that deletes would reach more records than anybody meant.
 */
const heldIn = (old: Workflow | undefined): Held =>
  new Set(
    [old?.filter, ...allSteps(old?.steps ?? []).map((step) => ('filter' in step ? step.filter : undefined))]
      .flatMap(rulesIn)
      .flatMap(({ value, to }) => [value, to].flat()),
  )
const emailAddress = email.check(Schema.isMaxCodePoints(254))
export const isEmailAddress = (text: string): boolean => Schema.is(emailAddress)(text)
/** Turns the names in every text into IDs. */
function textsIn(scope: Scope, texts: Readonly<Record<string, string>>): Readonly<Record<string, string>> | Refusal {
  const kept: Record<string, string> = {}
  for (const [key, given] of Object.entries(texts)) {
    const text = mixedIn(scope, given)
    if (isRefusal(text)) return refuse(text.refused, `${key}: ${text.message}`)
    kept[key] = text
  }
  return kept
}
function plainIn(base: Base, scope: Scope, step: PlainInput, held: Held): PlainStep | Refusal {
  switch (step.kind) {
    case 'send':
      return sendIn(scope, step)
    case 'set':
    case 'add': {
      const target = step.kind === 'set' ? sourceIn(scope, undefined) : tableIn(base, step.table)
      if (isRefusal(target)) return target
      const values = writesIn(base, scope, target, step.values)
      if (isRefusal(values)) return values
      return step.kind === 'set' ? { ...step, values } : { ...step, table: target.id, values }
    }
    case 'find': {
      const table = tableIn(base, step.table)
      if (isRefusal(table)) return table
      const filter = filterIn(base, table, step.filter ?? { match: 'all', rules: [] }, held),
        equals = writesIn(base, scope, table, step.equals ?? {}),
        sorts = sortsIn(table, step.sorts ?? [])
      if (isRefusal(filter)) return filter
      if (isRefusal(equals)) return equals
      if (isRefusal(sorts)) return sorts
      const { id = '', kind, limit } = step
      return {
        id,
        kind,
        table: table.id,
        ...(rulesIn(filter).length === 0 ? {} : { filter }),
        ...(Object.keys(equals).length === 0 ? {} : { equals }),
        sorts,
        limit,
      }
    }
    case 'change': {
      const source = sourceIn(scope, step.of)
      if (isRefusal(source)) return source
      const { link: wanted, ...rest } = step,
        link = wanted === undefined || wanted === null ? undefined : find('field', source.fields, wanted)
      if (isRefusal(link)) return link
      if (link !== undefined && link.kind !== 'link')
        return refuse('invalid', `${link.name} is not a link to another table`)
      const target = link === undefined ? source : tableIn(base, link.table)
      if (isRefusal(target)) return target
      const values = writesIn(base, scope, target, step.values)
      return isRefusal(values) ? values : { ...rest, ...(link === undefined ? {} : { link: link.id }), values }
    }
    case 'delete': {
      const source = sourceIn(scope, step.of)
      return isRefusal(source) ? source : step
    }
    case 'comment': {
      const source = sourceIn(scope, step.of),
        text = mixedIn(scope, step.text)
      if (isRefusal(source)) return source
      return isRefusal(text) ? text : { ...step, text }
    }
    case 'email': {
      const texts = textsIn(scope, { to: step.to, subject: step.subject, text: step.text })
      if (isRefusal(texts)) return texts
      const parts = step.to.split(/[,;\n]/).flatMap((part) => (part.trim() === '' ? [] : [part.trim()])),
        wrong = parts.find((part) => !isMixed(part) && !isEmailAddress(part))
      if (parts.length === 0) return refuse('invalid', 'Say in "to" who gets the email')
      if (wrong !== undefined) return refuse('invalid', `"${wrong}" is not an email address`)
      const { to = '', subject = '', text = '' } = texts
      return { ...step, to, subject, text }
    }
    case 'app': {
      const app = apps[step.app],
        unknown = Object.keys(step.fields).find((key) => !app.fields.some((field) => field.key === key)),
        fields = textsIn(scope, step.fields)
      if (isRefusal(fields)) return fields
      if (unknown !== undefined)
        return refuse(
          'invalid',
          `${app.title} has no field "${unknown}". It has ${app.fields.map(({ key }) => key).join(', ')}`,
        )
      const problem = appProblem(step.app, fields)
      return problem === undefined ? { ...step, fields } : refuse('invalid', problem)
    }
    case 'script': {
      const input = textsIn(scope, step.input)
      return isRefusal(input) ? input : { ...step, id: step.id ?? '', input }
    }
  }
}
function stepsIn(
  base: Base,
  start: Scope,
  given: readonly StepInput[],
  context: Context,
  held: Held,
): readonly Step[] | Refusal {
  const taken: Record<string, true> = {}
  /** Reads steps in order, where each one sees the ones before it. */
  function list(scope: Scope, inputs: readonly StepInput[]): readonly Step[] | Refusal {
    let seen = scope
    return each(inputs, (input) => {
      const id = idFor(input.id, stepId, 's_', taken, context)
      if (isRefusal(id)) return id
      taken[id] = true
      const step = stepIn(seen, { ...input, id })
      if (!isRefusal(step)) seen = afterStep(base, seen, step)
      return step
    })
  }
  function stepIn(scope: Scope, step: StepInput): Step | Refusal {
    if (step.kind === 'repeat') {
      const source = sourceIn(scope, step.of),
        steps = isRefusal(source) ? source : list(scope, step.steps)
      return isRefusal(steps) ? steps : { ...step, steps }
    }
    if (step.kind !== 'if') return plainIn(base, scope, step, held)
    const { id, kind, of } = step,
      hasRules = step.filter !== undefined && step.filter !== null && rulesIn(step.filter as Filter).length > 0,
      hasText = step.text !== undefined && step.text !== null && step.text !== ''
    if (!hasRules && !hasText && of === undefined)
      return refuse('invalid', 'Say what "if" looks at: rules in filter, or a text and what it is')
    const source = hasRules || of !== undefined ? sourceIn(scope, of) : undefined
    if (isRefusal(source)) return source
    const filter =
        source === undefined || !hasRules
          ? undefined
          : filterIn(base, source, step.filter ?? { match: 'all', rules: [] }, held),
      text = hasText ? mixedIn(scope, step.text ?? '') : undefined,
      is = hasText ? mixedIn(scope, step.is ?? '') : undefined
    if (isRefusal(filter)) return filter
    if (isRefusal(text)) return text
    if (isRefusal(is)) return is
    const yes = list(scope, step.yes),
      no = list(scope, step.no)
    if (isRefusal(yes)) return yes
    if (isRefusal(no)) return no
    return {
      id,
      kind,
      ...(of === undefined ? {} : { of }),
      ...(filter === undefined ? {} : { filter }),
      ...(text === undefined ? {} : { text, is: is ?? '' }),
      yes,
      no,
    }
  }
  const steps = list(start, given)
  return Object.keys(taken).length > mostSteps
    ? refuse('too_large', `A workflow has at most ${mostSteps} steps, those inside others included`)
    : steps
}

function scheduleIn(schedule: Schedule | undefined, context: Context): Schedule | Refusal {
  if (schedule === undefined)
    return refuse(
      'invalid',
      'Say in schedule when it runs, such as {"every": "day", "at": "09:00", "zone": "Europe/Paris"}',
    )
  if ('zone' in schedule && !isZone(schedule.zone))
    return refuse('invalid', `"${schedule.zone}" is not a time zone. Use a name such as Europe/Paris, or UTC`)
  return nextAfter(schedule, Date.parse(context.now)) === undefined
    ? refuse('invalid', 'That time has passed')
    : schedule
}
/** What is not given stays as it was, even if a field it needs is gone. The run says so then. */
function workflowIn(
  base: Base,
  about: Pick<Workflow, 'id' | 'order' | 'table' | 'name'>,
  input: WorkflowParts,
  context: Context,
  old?: Workflow,
): Workflow | Refusal {
  const table = base.tables[about.table]
  if (table === undefined) return refuse('not_there', 'The table of this workflow is not there')
  const when = input.when ?? old?.when ?? 'added',
    isSame = when === old?.when
  const filter =
    input.filter === undefined
      ? hasRecord(when)
        ? old?.filter
        : undefined
      : input.filter === null
        ? undefined
        : filterIn(base, table, input.filter, heldIn(old))
  if (isRefusal(filter)) return filter
  const hasRules = rulesIn(filter).length > 0
  if (hasRules && !hasRecord(when))
    return refuse('invalid', 'This trigger comes without a record, so it has no filter. Add a find step instead')
  if (when === 'matches' && !hasRules) return refuse('invalid', 'Say in the filter what a record has to match')

  if ((input.fields?.length ?? 0) > 0 && when !== 'changed')
    return refuse('invalid', 'Only "changed" looks at certain fields')
  const fields =
    when !== 'changed' || input.fields === null
      ? []
      : input.fields === undefined
        ? (old?.fields ?? [])
        : each(input.fields, (key) => {
            const field = find('field', table.fields, key)
            if (isRefusal(field)) return field
            return takesFrom(field)
              ? refuse('invalid', `${field.name} follows records of another table. Set off a workflow of that table`)
              : field.id
          })
  if (isRefusal(fields)) return fields

  if (input.schedule !== undefined && input.schedule !== null && when !== 'schedule')
    return refuse('invalid', 'Only a workflow with "when": "schedule" has a schedule')
  const schedule =
    when !== 'schedule'
      ? undefined
      : input.schedule === undefined && isSame
        ? old?.schedule
        : scheduleIn(input.schedule ?? undefined, context)
  if (isRefusal(schedule)) return schedule

  const steps =
    input.steps === undefined && isSame
      ? (old?.steps ?? [])
      : stepsIn(
          base,
          scopeOf(base, { table: table.id, when }),
          input.steps ?? ((old?.steps ?? []) as readonly StepInput[]),
          context,
          heldIn(old),
        )
  if (isRefusal(steps)) return steps
  return {
    ...about,
    name: input.name ?? about.name,
    on: input.on ?? old?.on ?? true,
    when,
    ...(filter === undefined || !hasRules ? {} : { filter }),
    ...(fields.length === 0 ? {} : { fields }),
    ...(schedule === undefined ? {} : { schedule }),
    steps,
  }
}

export const workflowEdits = [
  edit(
    {
      name: 'addWorkflow',
      says: 'Make something happen by itself: when a record is added, changed or comes to match a filter, a form is sent, somebody comments, at set times, when a webhook is called, or by hand',
      example: {
        name: 'Plan a call with new leads',
        table: 'People',
        when: 'matches',
        filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
        steps: [
          {
            id: 's_open',
            kind: 'find',
            table: 'Tasks',
            filter: { match: 'all', rules: [{ field: 'Done', test: 'is', value: false }] },
            equals: { Person: { record: true } },
          },
          {
            kind: 'if',
            of: 's_open',
            yes: [{ kind: 'comment', text: 'Has {s_open} open tasks: {s_open.Name}' }],
            no: [{ kind: 'add', table: 'Tasks', values: { Name: 'Call {Name}', Person: { record: true } } }],
          },
        ],
      },
    },
    { id: ownId, table: tableKey, ...workflowParts, name },
    (puts, { id: given, table: tableName, ...input }, context) => {
      const table = tableIn(puts.base, tableName)
      if (isRefusal(table)) return table
      if (Object.keys(puts.base.workflows).length >= mostWorkflows)
        return refuse('too_large', `A base has at most ${mostWorkflows} workflows`)
      const id = idFor(given, workflowId, 'w_', puts.base.workflows, context)
      if (isRefusal(id)) return id
      const about = { id, table: table.id, name: input.name, order: last(inOrder(puts.base.workflows)) }
      const workflow = workflowIn(puts.base, about, input, context)
      if (isRefusal(workflow)) return workflow
      puts.set(`workflows/${id}`, workflow)
      return undefined
    },
  ),
  edit(
    {
      name: 'changeWorkflow',
      says: 'Change a workflow, or turn it on or off. What is not named stays as it is',
      example: { workflow: 'Plan a call with new leads', on: false },
    },
    { workflow: key, ...workflowParts },
    (puts, { workflow: workflowName, ...input }, context) => {
      const old = find('workflow', puts.base.workflows, workflowName)
      if (isRefusal(old)) return old
      if (input.on !== undefined && Object.keys(input).length === 1) {
        puts.set(`workflows/${old.id}/on`, input.on)
        return undefined
      }
      const { id, table, name, order } = old
      const workflow = workflowIn(puts.base, { id, table, name, order }, input, context, old)
      if (isRefusal(workflow)) return workflow
      puts.set(`workflows/${old.id}`, workflow)
      return undefined
    },
  ),
  deleting('workflow'),
]
