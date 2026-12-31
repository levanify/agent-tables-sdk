/** Changing a base, and what edits and formulas there are. */
import { edits as allEdits, formulaFunctions, patternLimit } from '@agent-tables/engine'
import { inputJsonSchema, keeping, list, text, trimmedText } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { NotThere, refuse } from '../data/refusals.ts'
import { Changes } from '../services/changes.ts'
import { act, fingerprint } from './action.ts'
import { base, changeId, revision } from './inputs.ts'
import { save } from './saving.ts'
import { changed, optional, part, saved } from './shapes.ts'

const draft = 'https://json-schema.org/draft/2020-12/schema'
const operationKey = text(128, 1).annotate({
  description: 'One intent for this connection and base. Reuse only with identical inputs, including revision.',
})
const formula = Schema.Struct({
  ...{ name: Schema.String, kind: Schema.String, written: Schema.String, says: Schema.String },
  ...{ example: Schema.String, gives: optional(Schema.String) },
})

export const editActions = [
  act({
    name: 'edit_base',
    description:
      'Make a batch of edits, completely or not at all. Each edit is an object with its name in edit and its input beside it, as list_edits shows: {"edit": "addRecords", "table": "Orders", "records": [{"values": {"Name": "Tea", "Amount": 12}}]}. Fields have a name and a kind. The reply has the new revision and the IDs that were made.',
    scope: 'write',
    path: '/bases/:base/edits',
    kit: {},
    input: {
      base,
      revision: revision.annotate({ description: 'From read_base, read_records, create_base or your last edit_base' }),
      edits: list(keeping({ edit: text(60) }), 1_000, 1),
      says: trimmedText(300, 1).annotate({ description: 'What you did, in a few words. People see it in the history' }),
      changeId,
      operationKey: Schema.optional(operationKey),
    },
    answer: Schema.Struct(saved),
    run: (asked, actor) => {
      const { base, changeId, operationKey, ...sent } = asked
      return operationKey === undefined
        ? save(actor, base, { ...sent, changeId })
        : save(actor, base, {
            ...sent,
            operation: { intent: fingerprint({ operationKey }), fingerprint: fingerprint(asked) },
          })
    },
  }),
  act({
    name: 'edit_outcome',
    description: 'Check the outcome of your operationKey before retrying a lost edit_base reply.',
    scope: 'read',
    path: '/bases/:base/outcome',
    kit: {},
    input: { base, operationKey },
    answer: Schema.Struct({
      change: changed.change,
      revision: changed.revision,
      status: Schema.Literal('committed'),
    }),
    run: Effect.fnUntraced(function* ({ base, operationKey }, actor) {
      return yield* (yield* Changes).outcome(actor, base, fingerprint({ operationKey }))
    }),
  }),
  act({
    name: 'list_edits',
    description: 'What edit_base can do, each with an example. Name some to get their exact input as JSON Schema.',
    scope: 'read',
    path: '/edits',
    kit: {},
    input: { names: Schema.optional(list(Schema.String, 40)) },
    answer: Schema.Struct({
      edits: Schema.Array(
        Schema.Struct({ edit: Schema.String, says: Schema.String, example: part, input: optional(part) }),
      ),
      unknown: optional(Schema.Array(Schema.String)),
    }),
    errors: [NotThere],
    run: Effect.fnUntraced(function* ({ names }) {
      const unknown = (names ?? []).filter((name) => allEdits.every((edit) => edit.name !== name))
      if (unknown.length > 0 && unknown.length === names?.length)
        return yield* refuse(
          'not_there',
          `There is no edit ${unknown.join(' or ')}. Call this without names to see them all`,
        )
      return {
        edits: allEdits
          .filter((edit) => names === undefined || names.includes(edit.name))
          .map((edit) => ({
            edit: edit.name,
            says: edit.says,
            example: { edit: edit.name, ...edit.example },
            ...(names === undefined
              ? {}
              : { input: { $schema: draft, ...inputJsonSchema(edit.input, { reused: 'ref' }) } }),
          })),
        ...(unknown.length === 0 ? {} : { unknown }),
      }
    }),
  }),
  act({
    name: 'list_functions',
    description:
      'The functions a formula field can use, each with an example and what it gives. Fields go in braces: {Price}.',
    scope: 'read',
    path: '/functions',
    kit: {},
    input: {},
    answer: Schema.Struct({ functions: Schema.Array(formula), patterns: Schema.String }),
    errors: [],
    run: () => Effect.succeed({ functions: formulaFunctions, patterns: patternLimit }),
  }),
] as const
