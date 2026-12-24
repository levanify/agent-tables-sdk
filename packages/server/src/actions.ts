import {
  edits as allEdits,
  describeBase,
  describeRecords,
  filterInput,
  hows,
  isRefusal,
  type RawEdit,
  type Refusal,
  sortInput,
  summary,
  tableFromCsv,
} from '@agent-tables/engine'
import { z } from 'zod'
import { csvOf } from './csv.ts'
import type { Parts } from './http.ts'
import type { Actor } from './people.ts'
import { newId } from './tokens.ts'

type Result = object | Refusal
/** One thing an agent can do. The MCP tools, the HTTP API and its description are all made from these. */
export interface Action {
  readonly name: string
  readonly says: string
  readonly reads: boolean
  readonly method: 'GET' | 'POST'
  /** Under /v1. A part such as :base is taken from the input. */
  readonly path: string
  readonly input: z.ZodObject
  readonly run: (parts: Parts, actor: Actor, input: unknown) => Result | Promise<Result>
}
function action<Shape extends z.ZodRawShape>(
  about: Omit<Action, 'input' | 'run'>,
  shape: Shape,
  run: (parts: Parts, actor: Actor, input: z.output<z.ZodObject<Shape, z.core.$strict>>) => Result | Promise<Result>,
): Action {
  const input = z.strictObject(shape)
  return { ...about, input, run: (parts, actor, given) => run(parts, actor, input.parse(given)) }
}

const base = z.string().describe('The ID of a base, a_...')
const revision = z.int().nonnegative()
const title = z.string().trim().min(1).max(200)
const changeId = z
  .string()
  .min(8)
  .max(100)
  .optional()
  .describe('Your own ID for this change. Sent twice with the same one, it happens once')
const ask = {
  base,
  table: z.string().describe('The ID or name of a table'),
  view: z.string().optional().describe('Only what this view shows, in its order'),
  filter: filterInput.optional(),
  search: z.string().max(200).optional().describe('Text to look for in any field'),
}
/** Edits of one agent do not clash with each other, however far apart they are. */
const sessionOf = (actor: Actor) => `agent ${actor.person.id} ${actor.shownAs}`

export const actions: readonly Action[] = [
  action(
    {
      name: 'list_bases',
      says: 'The bases this person can open, newest change first.',
      reads: true,
      method: 'GET',
      path: '/bases',
    },
    {},
    ({ bases, origin }, actor) => ({
      bases: bases.list(actor).map((one) => ({ ...one, address: `${origin}/#${one.id}` })),
    }),
  ),
  action(
    {
      name: 'create_base',
      says: 'Make an empty base. Only this person can open it until they share it.',
      reads: false,
      method: 'POST',
      path: '/bases',
    },
    { title },
    ({ bases, origin }, actor, { title }) => {
      const made = bases.create(actor, title)
      return isRefusal(made) ? made : { base: made, revision: 0, address: `${origin}/#${made}` }
    },
  ),
  action(
    {
      name: 'read_base',
      says: 'The tables with their fields and views, and the forms, dashboards and workflows. Not the records. Pass revision on to edit_base.',
      reads: true,
      method: 'GET',
      path: '/bases/:base',
    },
    { base },
    ({ bases }, actor, { base }) => {
      const role = bases.access(actor, base)
      if (isRefusal(role)) return role
      const now = bases.read(base)
      return { title: bases.title(base), yourRole: role, revision: now.revision, ...describeBase(now.base) }
    },
  ),
  action(
    {
      name: 'read_records',
      says: 'Records of a table, found by view, filter, search or ID. Blank fields are left out.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/records',
    },
    {
      ...ask,
      sorts: z.array(sortInput).max(10).optional(),
      ids: z.array(z.string()).max(1_000).optional(),
      fields: z.array(z.string()).max(200).optional().describe('Only these fields'),
      after: z.int().nonnegative().default(0).describe('How many records to skip: "next" of the reply before'),
      limit: z.int().min(1).max(1_000).default(100),
    },
    ({ bases }, actor, { base, after, limit, ...asked }) => {
      const role = bases.access(actor, base)
      if (isRefusal(role)) return role
      const now = bases.read(base),
        found = describeRecords(now.base, asked, after, limit)
      return isRefusal(found) ? found : { revision: now.revision, ...found }
    },
  ),
  action(
    {
      name: 'summarize_records',
      says: 'Count records or take the sum, average, min or max of a field, whole or split by another field.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/summary',
    },
    {
      ...ask,
      by: z.string().optional().describe('The field to split by'),
      measure: z
        .strictObject({ how: z.enum(hows).exclude(['list']), field: z.string().optional() })
        .optional()
        .describe('Counts if left out'),
    },
    ({ bases }, actor, { base, ...asked }) => {
      const role = bases.access(actor, base)
      return isRefusal(role) ? role : summary(bases.read(base).base, asked as Parameters<typeof summary>[1])
    },
  ),
  action(
    {
      name: 'list_edits',
      says: 'What edit_base can do, each with an example. Name some to get their exact input as JSON Schema.',
      reads: true,
      method: 'GET',
      path: '/edits',
    },
    { names: z.array(z.string()).max(40).optional() },
    (_parts, _actor, { names }) => ({
      edits: allEdits
        .filter((edit) => names === undefined || names.includes(edit.name))
        .map((edit) => ({
          edit: edit.name,
          says: edit.says,
          example: { edit: edit.name, ...edit.example },
          ...(names === undefined
            ? {}
            : { input: z.toJSONSchema(edit.input, { io: 'input', unrepresentable: 'any' }) }),
        })),
    }),
  ),
  action(
    {
      name: 'edit_base',
      says: 'Make a batch of edits, completely or not at all. The reply has the new revision and the IDs that were made.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/edits',
    },
    {
      base,
      revision: revision.describe('From read_base, read_records, create_base or your last edit_base'),
      edits: z
        .array(z.looseObject({ edit: z.string().max(60) }))
        .min(1)
        .max(1_000),
      says: z.string().trim().min(1).max(300).describe('What you did, in a few words. People see it in the history'),
      changeId,
    },
    ({ bases }, actor, { base, revision, edits, says, changeId }) =>
      save(bases, actor, base, revision, edits, says, changeId),
  ),
  action(
    {
      name: 'import_csv',
      says: 'Make a table from CSV text with headings in the first line. The kinds of the fields are guessed.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/import',
    },
    { base, name: title.describe('The name of the new table'), csv: z.string().min(1).max(10_000_000), changeId },
    ({ bases }, actor, { base, name, csv, changeId }) => {
      const may = bases.access(actor, base, 'editor')
      if (isRefusal(may)) return may
      const edits = tableFromCsv(name, newId('t_'), csv)
      return isRefusal(edits)
        ? edits
        : save(bases, actor, base, bases.read(base).revision, edits, `Import ${name}`, changeId)
    },
  ),
  action(
    {
      name: 'export_csv',
      says: 'A table as CSV text, whole or as one view shows it.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/csv',
    },
    { base, table: ask.table, view: ask.view },
    ({ bases }, actor, { base, table, view }) => {
      const role = bases.access(actor, base)
      if (isRefusal(role)) return role
      const csv = csvOf(bases.read(base).base, table, view)
      return isRefusal(csv) ? csv : { csv }
    },
  ),
  action(
    {
      name: 'undo_change',
      says: 'Take back one change of this person or their agents. It is refused if others have built on it.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/undo',
    },
    { base, change: z.string().describe('The ID of a change, h_...'), changeId },
    ({ bases }, actor, { base, change, changeId }) => {
      const undone = bases.undo(actor, base, {
        undoes: change,
        session: sessionOf(actor),
        changeId: changeId ?? newId(''),
      })
      return isRefusal(undone) ? undone : { revision: undone.revision, change: undone.id }
    },
  ),
  action(
    {
      name: 'base_history',
      says: 'Who changed what, newest first.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/history',
    },
    { base, before: revision.optional().describe('Only changes before this revision') },
    ({ bases }, actor, { base, before }) => {
      const role = bases.access(actor, base)
      return isRefusal(role) ? role : { changes: bases.history(base, before) }
    },
  ),
]

function save(
  bases: Parts['bases'],
  actor: Actor,
  base: string,
  baseRevision: number,
  edits: readonly RawEdit[],
  says: string,
  changeId = newId(''),
): Result {
  const change = bases.edit(actor, base, { changeId, says, edits, baseRevision, session: sessionOf(actor) })
  if (isRefusal(change)) return change
  // The ID is the last part of the place of everything that is new.
  const made = change.puts.flatMap(({ at, before, after }) => {
    const id = at.split('/').at(-1) ?? ''
    return before === null && after !== null && typeof after === 'object' && !Array.isArray(after) && 'id' in after
      ? [id]
      : []
  })
  return { revision: change.revision, change: change.id, made }
}
