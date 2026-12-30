/** Changing a base, and what edits and formulas there are. */
import { edits as allEdits, formulaFunctions, patternLimit, refuse } from '@agent-tables/engine'
import { z } from 'zod'
import { action, fingerprint } from '../action.ts'
import { base, changeId, revision } from './inputs.ts'
import { save } from './saving.ts'

const operationKey = z
  .string()
  .min(1)
  .max(128)
  .describe('One intent for this connection and base. Reuse only with identical inputs, including revision.')

export const editActions = [
  action(
    {
      name: 'edit_base',
      kit: {},
      says: 'Make a batch of edits, completely or not at all. Each edit is an object with its name in edit and its input beside it, as list_edits shows: {"edit": "addRecords", "table": "Orders", "records": [{"values": {"Name": "Tea", "Amount": 12}}]}. Fields have a name and a kind. The reply has the new revision and the IDs that were made.',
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
      operationKey: operationKey.optional(),
    },
    ({ bases }, actor, args) => {
      const { base, revision, edits, says, changeId, operationKey } = args
      const operation =
        operationKey === undefined
          ? undefined
          : { intent: fingerprint({ operationKey }), fingerprint: fingerprint(args) }
      return save(bases, actor, base, revision, edits, says, operation ? undefined : changeId, operation)
    },
  ),
  action(
    {
      name: 'edit_outcome',
      kit: {},
      says: 'Check the outcome of your operationKey before retrying a lost edit_base reply.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/outcome',
    },
    { base, operationKey },
    ({ bases }, actor, { base, operationKey }) => bases.outcome(actor, base, fingerprint({ operationKey })),
  ),
  action(
    {
      name: 'list_edits',
      kit: {},
      says: 'What edit_base can do, each with an example. Name some to get their exact input as JSON Schema.',
      reads: true,
      method: 'GET',
      path: '/edits',
    },
    { names: z.array(z.string()).max(40).optional() },
    (_parts, _actor, { names }) => {
      const unknown = (names ?? []).filter((name) => allEdits.every((edit) => edit.name !== name))
      if (unknown.length > 0 && unknown.length === names?.length)
        return refuse('not_there', `There is no edit ${unknown.join(' or ')}. Call this without names to see them all`)
      return {
        edits: allEdits
          .filter((edit) => names === undefined || names.includes(edit.name))
          .map((edit) => ({
            edit: edit.name,
            says: edit.says,
            example: { edit: edit.name, ...edit.example },
            ...(names === undefined
              ? {}
              : { input: z.toJSONSchema(edit.input, { io: 'input', unrepresentable: 'any', reused: 'ref' }) }),
          })),
        ...(unknown.length === 0 ? {} : { unknown }),
      }
    },
  ),
  action(
    {
      name: 'list_functions',
      kit: {},
      says: 'The functions a formula field can use, each with an example and what it gives. Fields go in braces: {Price}.',
      reads: true,
      method: 'GET',
      path: '/functions',
    },
    {},
    () => ({ functions: formulaFunctions, patterns: patternLimit }),
  ),
] as const
