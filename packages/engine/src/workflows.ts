import { appProblem, apps } from './apps.ts'
import { cell, nameOf, textOf } from './cells.ts'
import { idsFrom, type RawEdit, request } from './change.ts'
import type { Context } from './edits/edit.ts'
import { isEmailAddress, isJson } from './edits/workflows.ts'
import { jsonIn } from './json.ts'
import { allSteps, fill, hasRecord, onlyPlace, type Place } from './mixed.ts'
import {
  type AppName,
  type Base,
  type Field,
  type Filter,
  fieldsOf,
  inOrder,
  isWorkedOut,
  type PlainStep,
  type Row,
  type Step,
  type Table,
  type Workflow,
  type Written,
} from './model.ts'
import { personName } from './people.ts'
import { dayOf, passesAll, query } from './query.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import { recordDone, touchedBy } from './report.ts'
import { type Json, type Put, same, valueAt } from './tree.ts'
import { readable, ruleField, valueIn } from './values.ts'

export interface Due {
  readonly workflow: Workflow
  /** The records that set it off. None for a schedule or a webhook. */
  readonly records: readonly string[]
  /** What came along: the JSON of a webhook, or a comment. */
  readonly data?: Json | undefined
}

/** Whether somebody changed one of these fields, or any if there are none. A field that was set up anew is not a change. */
function isChanged(before: Base, after: Base, table: string, id: string, fields: readonly string[] = []): boolean {
  const was = before.tables[table],
    is = after.tables[table],
    [old, row] = [was?.records[id], is?.records[id]]
  if (was === undefined || is === undefined || old === undefined || row === undefined) return false
  return Object.values(is.fields).some((field) => {
    const then = was.fields[field.id]
    if (then?.kind !== field.kind || (then.kind === 'date' && field.kind === 'date' && then.time !== field.time))
      return false
    if (fields.length === 0 ? isWorkedOut(field) : !fields.includes(field.id)) return false
    return !same(cell(before, was, old, then), cell(after, is, row, field))
  })
}
/** The workflows that a change sets off, each with the records it is about. */
export function due(
  before: Base,
  after: Base,
  { puts, via }: { readonly puts: readonly Put[]; readonly via: string },
): readonly Due[] {
  const waiting = inOrder(after.workflows).filter(
    ({ on, when }) => on && when !== 'schedule' && when !== 'webhook' && when !== 'pressed',
  )
  // What a sync brings sets off nothing, so that two bases that fill each other cannot go on for ever.
  if (waiting.length === 0 || via === 'sync') return []
  const touched = touchedBy(before, after, puts)
  const comments = puts.flatMap(({ at, before }) => {
    const [top, id = '', part] = at.split('/')
    return top === 'comments' && part === undefined && before === null ? (after.comments[id] ?? []) : []
  })
  return waiting.flatMap((workflow): readonly Due[] => {
    const now = after.tables[workflow.table],
      was = before.tables[workflow.table]
    if (now === undefined || (workflow.when === 'submitted' && via !== 'form')) return []
    const fits = (row: Row | undefined) => row !== undefined && passesAll(after, now, row, workflow.filter)
    if (workflow.when === 'commented')
      return comments
        .filter(({ table, record }) => table === now.id && fits(now.records[record]))
        .map(({ record, text, byName }) => ({ workflow, records: [record], data: { text, by: byName } }))
    const records = [...(touched.get(workflow.table) ?? [])].filter((id) => {
      const old = was?.records[id]
      if (!fits(now.records[id])) return false
      if (workflow.when === 'changed') return isChanged(before, after, now.id, id, workflow.fields)
      if (workflow.when !== 'matches') return old === undefined
      return old === undefined || was === undefined || !passesAll(before, was, old, workflow.filter)
    })
    return records.length === 0 ? [] : [{ workflow, records }]
  })
}

/** What a step did, or would do. */
export interface Ran {
  readonly step: string
  readonly says: string
  /** Only when somebody tries a workflow. */
  readonly shows?: readonly Shown[]
}
export type Shown =
  | {
      readonly did: 'found' | 'added' | 'changed' | 'deleted'
      readonly table: string
      readonly record: string
      readonly values?: Readonly<Record<string, Json>>
    }
  | { readonly did: 'commented'; readonly record: string; readonly text: string }
  | ({ readonly did: 'sent' } & Omit<Message, 'step'>)
  /** `problem` says why this one would not arrive. */
  | {
      readonly did: 'emailed'
      readonly to: string
      readonly subject: string
      readonly text: string
      readonly problem?: string
    }
  | ({ readonly did: 'posted'; readonly problem?: string } & Omit<Posting, 'step'>)
  | { readonly did: 'gave'; readonly output: Json }
/** One email to one address, or to a person whose address the server knows. */
export interface Letter {
  readonly step: number
  readonly to: { readonly address: string } | { readonly person: string }
  readonly subject: string
  readonly text: string
}
/** What goes to another service over a connection that the server keeps. */
export interface Posting {
  readonly step: number
  readonly app: AppName
  readonly connection: string
  readonly fields: Readonly<Record<string, string>>
}
export type Sending = Message | Letter | Posting
/** A script that has to run before the workflow can go on. */
export interface Script {
  readonly code: string
  readonly input: Json
}
export type ScriptAnswer = { readonly output: Json } | { readonly problem: string }
export interface Message {
  /** Which entry of the steps that ran it belongs to. */
  readonly step: number
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: string
}
export interface Outcome {
  /** The base with everything done, or as it was if there is a problem. */
  readonly base: Base
  readonly puts: readonly Put[]
  readonly sends: readonly Sending[]
  readonly steps: readonly Ran[]
  readonly problem?: string
  /** Scripts without an answer yet. Nothing was done. Run them, and carry the workflow out again with the answers. */
  readonly wants?: readonly Script[]
}
export interface Way {
  /** Keeps what each step does, for people to look at. */
  readonly shows?: boolean
  /** Asked now and then. Once it is, the run stops. */
  readonly isLate?: () => boolean
  /** What a script gave. Undefined if it has not run yet. Without this, a workflow with scripts does nothing. */
  readonly answer?: (script: Script) => ScriptAnswer | undefined
}
export const hasScripts = ({ steps }: Workflow): boolean => allSteps(steps).some(({ kind }) => kind === 'script')

const mostRecords = 5_000,
  mostRepeats = 500,
  mostShown = 20,
  mostRecipients = 50,
  mostScripts = 200,
  mostInput = 200_000
const counted = (count: number, thing = 'record'): string => `${count} ${thing}${count === 1 ? '' : 's'}`
/** One record that set the workflow off, with what its steps have found so far. */
interface Line {
  readonly record: string | undefined
  readonly found: Map<string, readonly string[]>
  /** What scripts gave, by step. */
  readonly outputs: Map<string, Json>
}
/** Where values are read: a line and, where a step goes through the records of an earlier one, the one it is at. */
interface At {
  readonly line: Line
  readonly of?: string | undefined
  readonly record?: string
}

/**
 * Carries out a workflow: every step for all the records that set it off, one step after another. Either all
 * of it is done or none. Sending is left to the caller.
 */
export function carryOut(base: Base, due: Due, context: Context, way: Way = {}): Outcome {
  const work = new Work(base, due, context, way),
    problem = work.all()
  if (work.wants.length > 0) return { base, puts: [], sends: [], steps: [], wants: work.wants }
  return problem === undefined
    ? { base: work.base, puts: work.puts, sends: work.sends, steps: work.steps }
    : { base, puts: [], sends: [], steps: work.steps, problem: problem.message }
}
export interface Tried {
  /** Whether the record passes the rules of the workflow, so that it would run. */
  readonly fits: boolean
  readonly steps: readonly Ran[]
  readonly problem?: string
  /** Scripts to run first, as in an outcome. */
  readonly wants?: readonly Script[]
}
/** What a workflow would do for one record, or with this JSON. Nothing changes. */
export function tryOut(
  base: Base,
  workflow: Workflow,
  { record, data }: { readonly record?: string | undefined; readonly data?: Json | undefined },
  { now, ...way }: { readonly now: string } & Omit<Way, 'shows'>,
): Tried | Refusal {
  const table = base.tables[workflow.table],
    needsRecord = hasRecord(workflow.when),
    row =
      needsRecord && record !== undefined && Object.hasOwn(table?.records ?? {}, record)
        ? table?.records[record]
        : undefined
  if (table === undefined) return noTable()
  if (needsRecord && record === undefined) return refuse('invalid', 'Choose a record to try it on')
  if (needsRecord && row === undefined) return refuse('not_there', `There is no record ${record} in ${table.name}`)
  const by = `workflow ${workflow.id}`,
    comment = { text: 'What somebody wrote', by: 'Somebody' }
  const { steps, problem, wants } = carryOut(
    base,
    {
      workflow,
      records: row === undefined ? [] : [row.id],
      data: data ?? (workflow.when === 'commented' ? comment : undefined),
    },
    { id: idsFrom('try'), by, byName: workflow.name, isOwner: false, now },
    { ...way, shows: true },
  )
  const fits = row === undefined || passesAll(base, table, row, workflow.filter)
  return {
    fits,
    steps,
    ...(problem === undefined ? {} : { problem }),
    ...(wants === undefined ? {} : { wants }),
  }
}
class Work {
  base: Base
  readonly puts: Put[] = []
  readonly sends: Sending[] = []
  readonly steps: Ran[] = []
  wants: readonly Script[] = []
  readonly #due: Due
  readonly #context: Context
  readonly #way: Way
  /** The table of each step that found or added records. */
  readonly #tables = new Map<string, string>()
  constructor(base: Base, due: Due, context: Context, way: Way) {
    this.base = base
    this.#due = due
    this.#context = context
    this.#way = way
  }
  all(): Refusal | undefined {
    const { records, workflow } = this.#due
    if (records.length > mostRecords)
      return refuse('too_large', `A workflow takes at most ${mostRecords} records at once`)
    // A rule about a deleted field lets everything pass, and this workflow may delete what passes.
    const lost = this.#lost(this.base.tables[workflow.table], workflow.filter)
    if (lost !== undefined) return lost
    const start: readonly (string | undefined)[] = records.length === 0 ? [undefined] : records
    return this.#run(
      workflow.steps,
      start.map((record) => ({ record, found: new Map(), outputs: new Map() })),
    )
  }
  #lost(table: Table | undefined, filter: Filter | undefined): Refusal | undefined {
    // Works for groups of rules as well, however deep they are.
    const fields = JSON.stringify(filter ?? {}).matchAll(/"field":"(f_\w+)"/g)
    for (const [, id = ''] of fields)
      if (table?.fields[id] === undefined)
        return refuse('not_there', 'A field that the rules look at was deleted. Set up the rules again')
    return undefined
  }
  #run(steps: readonly Step[], lines: readonly Line[]): Refusal | undefined {
    for (const step of steps) {
      if (this.#way.isLate?.() === true) return tooLong()
      const no = this.#step(step, lines)
      if (no !== undefined) return no
    }
    return undefined
  }
  #did(step: Step, says: string, shows: () => readonly Shown[] = () => []): void {
    this.steps.push({
      step: step.id ?? '',
      says,
      ...(this.#way.shows === true ? { shows: shows().slice(0, mostShown) } : {}),
    })
  }

  #step(step: Step, lines: readonly Line[]): Refusal | undefined {
    switch (step.kind) {
      case 'set':
      case 'change':
        return this.#change(step, lines)
      case 'add':
        return this.#add(step, lines)
      case 'find':
        return this.#find(step, lines)
      case 'delete': {
        const table = this.#tableOf(step.of),
          records = [...new Set(lines.flatMap((line) => this.#recordsAt({ line }, step.of)))]
        if (table === undefined) return noTable()
        return this.#edit(step, `Delete ${counted(records.length)} from ${table.name}`, records, {
          edit: 'deleteRecords',
          table: table.id,
          records,
        })
      }
      case 'comment': {
        const table = this.#tableOf(step.of)
        if (table === undefined) return noTable()
        const comments = lines.flatMap((line) =>
          this.#recordsAt({ line }, step.of).flatMap((record) => {
            const text = this.#text(step.text, { line, of: step.of, record }).trim().slice(0, 10_000)
            return text === '' ? [] : [{ edit: 'addComment', table: table.id, record, text }]
          }),
        )
        return this.#edit(step, `Comment on ${counted(comments.length)} in ${table.name}`, comments, ...comments)
      }
      case 'send': {
        const messages = lines.map((line) => this.#message(step, line)),
          [first] = messages
        this.sends.push(...messages)
        const host = first !== undefined && URL.canParse(first.url) ? new URL(first.url).host : 'an address'
        this.#did(step, `Send ${counted(messages.length, 'message')} to ${host}`, () =>
          messages.map(({ step: _step, ...message }) => ({ did: 'sent', ...message })),
        )
        return undefined
      }
      case 'email':
        return this.#email(step, lines)
      case 'app': {
        const { title, makes } = apps[step.app],
          postings = lines.map(
            (line): Omit<Posting, 'step'> => ({
              app: step.app,
              connection: step.connection,
              fields: Object.fromEntries(
                Object.entries(step.fields).map(([key, text]) => [key, this.#text(text, { line })]),
              ),
            }),
          )
        this.#send(postings)
        this.#did(step, `Send ${counted(postings.length, makes)} to ${title}, ${step.connection}`, () =>
          postings.map((posting) => ({
            did: 'posted',
            ...posting,
            ...problemIn(appProblem(posting.app, posting.fields)),
          })),
        )
        return undefined
      }
      case 'script':
        return this.#script(step, lines)
      case 'if': {
        const table = this.#tableOf(step.of),
          lost = this.#lost(table, step.filter)
        if (lost !== undefined) return lost
        if (step.of !== undefined && table === undefined) return noTable()
        const [yes, no]: readonly [Line[], Line[]] = [[], []]
        for (const line of lines) (this.#holds(step, table, line) ? yes : no).push(line)
        const one = lines.length === 1
        this.#did(step, one ? (yes.length === 1 ? 'Yes' : 'No') : `Yes for ${yes.length}, no for ${no.length}`)
        return (
          (yes.length > 0 ? this.#run(step.yes, yes) : undefined) ??
          (no.length > 0 ? this.#run(step.no, no) : undefined)
        )
      }
      case 'repeat': {
        const inner = lines.flatMap((line) =>
          this.#recordsAt({ line }, step.of).map((id) => ({
            record: line.record,
            found: new Map([...line.found, [step.of, [id]]]),
            outputs: new Map(line.outputs),
          })),
        )
        if (inner.length > mostRepeats) return refuse('too_large', `Steps are repeated at most ${mostRepeats} times`)
        this.#did(step, `Repeat ${counted(inner.length, 'time')}`)
        return inner.length === 0 ? undefined : this.#run(step.steps, inner)
      }
    }
  }
  /** The step is noted after what it sends. */
  #send(sends: readonly (Omit<Posting, 'step'> | Omit<Letter, 'step'>)[]): void {
    this.sends.push(...sends.map((one) => ({ step: this.steps.length, ...one })))
  }
  #email(step: Step & { readonly kind: 'email' }, lines: readonly Line[]): Refusal | undefined {
    const letters: Omit<Letter, 'step'>[] = []
    for (const line of lines) {
      const to = this.#recipients(step.to, { line })
      if (to.length > mostRecipients)
        return refuse('too_large', `An email goes to at most ${mostRecipients} people, not ${to.length}`)
      const at = { line },
        // One line: more of them would be headers of their own.
        subject = this.#text(step.subject, at)
          .toWellFormed()
          .replaceAll(/[\s\p{Cc}]+/gu, ' ')
          .trim()
          .slice(0, 300),
        text = this.#text(step.text, at).toWellFormed().slice(0, 100_000)
      for (const one of to) letters.push({ to: one, subject, text })
    }
    if (letters.length > mostRecords) return refuse('too_large', `A step sends at most ${mostRecords} emails`)
    this.#send(letters)
    this.#did(step, `Send ${counted(letters.length, 'email')}`, () =>
      letters.map(({ to, subject, text }) => ({
        did: 'emailed',
        to: 'person' in to ? personName(this.base, to.person) : to.address,
        subject,
        text,
        ...problemIn('person' in to || isEmailAddress(to.address) ? undefined : 'This is not an email address'),
      })),
    )
    return undefined
  }
  /** What a value holds is one address, so that nobody can send to many by writing them into a field. */
  #recipients(text: string, at: At): readonly Letter['to'][] {
    const people = new Set<string>(),
      addresses = new Map<string, string>()
    const add = (address: string) => {
      if (address.trim() !== '') addresses.set(address.trim().toLowerCase(), address.trim())
    }
    for (const part of text.split(/[,;\n]/)) {
      const only = onlyPlace(part)
      if (only?.kind === 'field') {
        const table = this.#tableOf(only.of),
          field = table?.fields[only.field]
        if (table === undefined || field === undefined) continue
        const isPerson = ruleField(this.base, table, field).kind === 'person'
        for (const id of this.#recordsAt(at, only.of)) {
          const row = table.records[id],
            value = row === undefined ? undefined : cell(this.base, table, row, field)
          if (!Array.isArray(value)) add(inWords(this.base, table, id, field))
          else if (isPerson) for (const person of value) people.add(String(person))
          else for (const one of value) add(String(one))
        }
      } else if (only === undefined) add(this.#text(part, at))
      else {
        const value = this.#place(only, at)
        if (Array.isArray(value)) for (const one of value) add(String(one))
        else add(this.#say(only, at))
      }
    }
    return [...[...people].map((person) => ({ person })), ...[...addresses.values()].map((address) => ({ address }))]
  }
  #script(step: Step & { readonly kind: 'script' }, lines: readonly Line[]): Refusal | undefined {
    const { answer } = this.#way
    if (answer === undefined) return refuse('invalid', 'Scripts run on a server, and there is none here')
    if (lines.length > mostScripts)
      return refuse('too_large', `A script runs for at most ${mostScripts} records at once, not ${lines.length}`)
    const scripts = lines.map(
      (line): Script => ({
        code: step.code,
        input: Object.fromEntries(Object.entries(step.input).map(([name, text]) => [name, this.#json(text, { line })])),
      }),
    )
    if (scripts.some(({ input }) => JSON.stringify(input).length > mostInput))
      return refuse('too_large', `A script takes at most ${mostInput / 1_000} kB of values`)
    const wants = scripts.filter((script) => answer(script) === undefined)
    if (wants.length > 0) {
      this.wants = wants
      return refuse('invalid', 'A script has to run first')
    }
    const outputs: Json[] = []
    for (const [at, script] of scripts.entries()) {
      const said = answer(script) ?? { output: null }
      if ('problem' in said) return refuse('invalid', `The script did not work: ${said.problem}`)
      lines[at]?.outputs.set(step.id, said.output)
      outputs.push(said.output)
    }
    this.#did(step, `Run the script ${counted(scripts.length, 'time')}`, () =>
      outputs.map((output) => ({ did: 'gave', output })),
    )
    return undefined
  }
  #holds(step: Step & { readonly kind: 'if' }, table: Table | undefined, line: Line): boolean {
    if (step.text !== undefined) {
      const [text, is] = [step.text, step.is ?? ''].map((one) => this.#text(one, { line }).trim().toLowerCase())
      if (text !== is) return false
    }
    if (step.of === undefined && step.filter === undefined) return true
    return this.#recordsAt({ line }, step.of).some((id) => {
      const row = table?.records[id]
      return table !== undefined && row !== undefined && passesAll(this.base, table, row, step.filter)
    })
  }

  /** Makes edits and notes the step. Says why if one is refused. */
  #edit(step: Step, says: string, about: readonly unknown[], ...edits: readonly RawEdit[]): Refusal | undefined {
    if (about.length > mostRecords) return refuse('too_large', `${says}: that is more than ${mostRecords} at once`)
    const before = this.base,
      done = about.length === 0 || edits.length === 0 ? undefined : request(before, edits, this.#context, 'editor')
    // Writing what is there already is fine.
    if (isRefusal(done) && done.refused !== 'no_change') return done
    if (done !== undefined && !isRefusal(done)) {
      this.base = done.base
      this.puts.push(...done.puts)
    }
    this.#did(step, says, () => (done === undefined || isRefusal(done) ? [] : shownIn(before, this.base, done.puts)))
    return undefined
  }
  #change(step: PlainStep & { readonly kind: 'set' | 'change' }, lines: readonly Line[]): Refusal | undefined {
    const of = step.kind === 'set' ? undefined : step.of,
      source = this.#tableOf(of),
      linkId = step.kind === 'set' ? undefined : step.link,
      link = linkId === undefined ? undefined : source?.fields[linkId]
    if (linkId !== undefined && link?.kind !== 'link')
      return refuse('not_there', 'The link this step follows was deleted')
    const table = link?.kind === 'link' ? this.base.tables[link.table] : source
    if (table === undefined || source === undefined) return noTable()
    const records = lines.flatMap((line) =>
      this.#recordsAt({ line }, of).flatMap((record) => {
        const row = source.records[record]
        if (row === undefined) return []
        const to = link === undefined ? [record] : cell(this.base, source, row, link)
        if (!Array.isArray(to) || to.length === 0) return []
        const values = this.#values(table, step.values, { line, of, record })
        return (to as readonly string[]).map((id) => ({ id, values }))
      }),
    )
    const count = new Set(records.map(({ id }) => id)).size
    return this.#edit(step, `Change ${counted(count)} in ${table.name}`, records, {
      edit: 'setValues',
      table: table.id,
      records,
      newOptions: true,
    })
  }
  #add(step: PlainStep & { readonly kind: 'add' }, lines: readonly Line[]): Refusal | undefined {
    const table = this.base.tables[step.table]
    if (table === undefined) return noTable()
    const records = lines.map((line) => {
      const id = this.#context.id('r_')
      return { id, values: this.#values(table, step.values, { line }) }
    })
    const no = this.#edit(step, `Add ${counted(records.length)} to ${table.name}`, records, {
      edit: 'addRecords',
      table: table.id,
      records,
      newOptions: true,
    })
    if (step.id !== undefined) {
      this.#tables.set(step.id, table.id)
      for (const [at, line] of lines.entries()) line.found.set(step.id, [records[at]?.id ?? ''])
    }
    return no
  }
  #find(step: PlainStep & { readonly kind: 'find' }, lines: readonly Line[]): Refusal | undefined {
    const table = this.base.tables[step.table]
    if (table === undefined) return noTable()
    const { equals = {}, filter, sorts, limit } = step
    const lost = this.#lost(table, filter)
    if (lost !== undefined) return lost
    const fields = Object.entries(equals).map(([id, written]) => ({ field: table.fields[id], written }))
    if (fields.some(({ field }) => field === undefined))
      return refuse('not_there', `A field of ${table.name} that this step looks at was deleted. Set up the step again`)
    this.#tables.set(step.id, table.id)
    const all = query(this.base, table, { filter, sorts }),
      shown = new Set<string>()
    for (const line of lines) {
      if (this.#way.isLate?.() === true) return tooLong()
      const rules = fields.map(({ field, written }) => ({
        field,
        value: field === undefined ? null : this.#wanted(field, written, line),
      }))
      // Nothing is the same as a blank, or as something the field cannot hold.
      const found = rules.some(({ value }) => value === null || isRefusal(value))
        ? []
        : all.filter((row) =>
            passesAll(this.base, table, row, {
              match: 'all',
              rules: rules.flatMap(({ field, value }) =>
                field === undefined || value === null || isRefusal(value)
                  ? []
                  : [{ field: field.id, test: Array.isArray(value) ? ('anyOf' as const) : ('is' as const), value }],
              ),
            }),
          )
      const ids = found.slice(0, limit).map(({ id }) => id)
      for (const id of ids) shown.add(id)
      line.found.set(step.id, ids)
    }
    this.#did(step, `Find ${counted(shown.size)} in ${table.name}`, () =>
      [...shown].slice(0, mostShown).map((id) => ({
        did: 'found',
        table: table.name,
        record: nameOf(this.base, table, id),
      })),
    )
    return undefined
  }

  #wanted(field: Field, written: Written, line: Line) {
    const value = valueIn(this.base, field, this.#value(written, { line }))
    return value === null && field.kind === 'checkbox' ? false : value
  }

  #tableOf(of: string | undefined): Table | undefined {
    return this.base.tables[(of === undefined ? this.#due.workflow.table : this.#tables.get(of)) ?? '']
  }
  /** The records of a step that are still there. */
  #recordsAt({ line, of: going, record }: At, of: string | undefined): readonly string[] {
    const ids =
        record !== undefined && going === of
          ? [record]
          : of === undefined
            ? line.record === undefined
              ? []
              : [line.record]
            : (line.found.get(of) ?? []),
      records = this.#tableOf(of)?.records ?? {}
    return ids.filter((id) => records[id] !== undefined)
  }
  #values(target: Table, writes: Readonly<Record<string, Written>>, at: At): Readonly<Record<string, Json>> {
    return Object.fromEntries(
      Object.entries(writes).flatMap(([id, written]) =>
        // A field that was deleted is left out.
        target.fields[id] === undefined ? [] : [[id, this.#value(written, at)]],
      ),
    )
  }
  #value(written: Written, at: At): Json {
    if ('record' in written) return [...this.#recordsAt(at, written.of)]
    if ('value' in written) return dayOf(written.value, this.base.zone) ?? written.value
    if ('from' in written) return this.#copy(at, written.of, written.from)
    const only = onlyPlace(written.text)
    if (only === undefined) return this.#text(written.text, at)
    // One field alone keeps its kind, so an amount stays a number.
    if (only.kind === 'field') return this.#copy(at, only.of, only.field)
    const value = this.#place(only, at)
    return typeof value === 'object' && value !== null ? this.#say(only, at) : value
  }
  /** One field of a record, the way it can be written again. */
  #copy(at: At, of: string | undefined, id: string): Json {
    const table = this.#tableOf(of),
      field = table?.fields[id],
      [record] = this.#recordsAt(at, of),
      row = table?.records[record ?? '']
    if (table === undefined || field === undefined || row === undefined) return null
    return field.kind === 'link' || field.kind === 'signature'
      ? ((cell(this.base, table, row, field) as Json | undefined) ?? null)
      : readable(this.base, table, row.id, field)
  }
  /** What is at a place, for JSON. */
  #place(place: Place, at: At): Json {
    switch (place.kind) {
      case 'record':
        return this.#recordsAt(at, undefined)[0] ?? null
      case 'data':
        return inside(this.#due.data ?? null, place.path)
      case 'count':
        return this.#recordsAt(at, place.of).length
      case 'output':
        return inside(at.line.outputs.get(place.of) ?? null, place.path)
      case 'field': {
        const table = this.#tableOf(place.of),
          field = table?.fields[place.field]
        if (table === undefined || field === undefined) return null
        const all = this.#recordsAt(at, place.of).map((id) => readable(this.base, table, id, field))
        return place.of === undefined || at.of === place.of ? (all[0] ?? null) : all
      }
    }
  }
  /** What is at a place, in words. */
  #say(place: Place, at: At): string {
    if (place.kind === 'field') {
      const table = this.#tableOf(place.of),
        field = table?.fields[place.field]
      if (table === undefined || field === undefined) return ''
      return this.#recordsAt(at, place.of)
        .map((id) => inWords(this.base, table, id, field))
        .filter((text) => text !== '')
        .join(', ')
    }
    const value = this.#place(place, at)
    if (Array.isArray(value) && value.every((one) => typeof one !== 'object')) return value.join(', ')
    return value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
  }
  #text(text: string, at: At): string {
    return fill(text, (place) => this.#say(place, at))
  }

  #message(step: PlainStep & { readonly kind: 'send' }, line: Line): Message {
    const { method = 'POST', headers = {} } = step,
      at = { line },
      // The step is noted after its messages.
      about = { step: this.steps.length, method }
    const url = fill(step.url, (place) => {
      const text = this.#say(place, at)
      // Two dots would lead to another path.
      return /^\.{1,2}$/.test(text) ? '' : encodeURIComponent(text.toWellFormed())
    })
    const isForm = Object.values(headers).some((value) => value.includes('x-www-form-urlencoded'))
    const body =
      method === 'GET' || (method === 'DELETE' && step.body === undefined)
        ? undefined
        : step.body === undefined
          ? JSON.stringify(this.#whole(line))
          : isJson(headers)
            ? JSON.stringify(this.#json((jsonIn(step.body) ?? null) as Json, at))
            : fill(step.body, (place) => {
                const text = this.#say(place, at)
                return isForm ? encodeURIComponent(text.toWellFormed()) : text
              })
    const filled = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [
        name,
        // Only what a header may hold.
        this.#text(value, at)
          .replaceAll(/[^\x20-\x7e\xa0-\xff]+/g, ' ')
          .trim(),
      ]),
    )
    const hasType = Object.keys(filled).some((name) => name.toLowerCase() === 'content-type')
    return {
      ...about,
      url,
      headers: body === undefined || hasType ? filled : { 'Content-Type': 'application/json', ...filled },
      ...(body === undefined ? {} : { body }),
    }
  }
  #json(value: Json, at: At): Json {
    if (typeof value === 'string') {
      const only = onlyPlace(value)
      return only === undefined ? this.#text(value, at) : this.#place(only, at)
    }
    if (Array.isArray(value)) return value.map((one: Json) => this.#json(one, at))
    return typeof value === 'object' && value !== null
      ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, this.#json(one, at)]))
      : value
  }
  /** What is sent when a step does not say: the record that set it off, and what came along. */
  #whole({ record }: Line): Json {
    const { workflow, data } = this.#due,
      table = this.base.tables[workflow.table]
    return {
      workflow: workflow.name,
      ...(data === undefined ? {} : { [workflow.when === 'commented' ? 'comment' : 'data']: data }),
      ...(table === undefined || record === undefined || table.records[record] === undefined
        ? {}
        : {
            table: table.name,
            record: {
              id: record,
              name: nameOf(this.base, table, record),
              values: Object.fromEntries(
                fieldsOf(table).map((field) => [field.name, readable(this.base, table, record, field)]),
              ),
            },
          }),
    }
  }
}
const problemIn = (problem: string | undefined) => (problem === undefined ? {} : { problem })
const noTable = (): Refusal => refuse('not_there', 'The table that this step needs was deleted')
const tooLong = (): Refusal =>
  refuse('too_large', 'This took too long, so nothing was done. Find fewer records, or change fewer at once')
function inside(value: Json, path: readonly string[]): Json {
  let now: Json = value
  for (const key of path) now = Array.isArray(now) ? (now[Number(key)] ?? null) : valueAt(now, key)
  return now
}
function inWords(base: Base, table: Table, id: string, field: Field): string {
  const row = table.records[id]
  return row === undefined ? '' : textOf(base, field, cell(base, table, row, field), table)
}
/** The records and comments that a step wrote, with the new values. */
function shownIn(before: Base, after: Base, puts: readonly Put[]): readonly Shown[] {
  const seen = new Set<string>()
  return puts.flatMap(({ at }): readonly Shown[] => {
    const [top, id = '', part, record = ''] = at.split('/'),
      place = `${id}/${record}`
    if (seen.has(place) || seen.size >= mostShown) return []
    if (top === 'comments') {
      const comment = after.comments[id],
        table = comment === undefined ? undefined : after.tables[comment.table]
      seen.add(place)
      return comment === undefined || table === undefined
        ? []
        : [{ did: 'commented', record: nameOf(after, table, comment.record), text: comment.text }]
    }
    if (top !== 'tables' || part !== 'records') return []
    seen.add(place)
    const done = recordDone(before, after, id, record)
    if (done === undefined) return []
    const { did, table, name, values } = done
    return [{ did, table: table.name, record: name, ...(did === 'deleted' ? {} : { values }) }]
  })
}
