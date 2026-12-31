/** AI fields. */
import { find, findRecords } from '@agent-tables/engine'
import { int, list, withDefault } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { orRefuse, refuse } from '../data/refusals.ts'
import { AiFields } from '../services/ai.ts'
import { Bases } from '../services/bases.ts'
import { act } from './action.ts'
import { ask, base } from './inputs.ts'
import { optional } from './shapes.ts'

const field = Schema.String.annotate({ description: 'The ID or name of a field that has "ai"' }),
  records = Schema.optional(list(Schema.String, 20_000, 1)).annotate({ description: 'Only these, by ID' })

export const aiActions = [
  act({
    name: 'run_ai_field',
    description:
      'Have AI write an AI field, for the blank records unless you say otherwise. It runs in the background: ai_waiting shows how far it is.',
    scope: 'write',
    path: '/bases/:base/ai/run',
    input: {
      ...ask,
      field,
      records,
      all: Schema.Boolean.pipe(withDefault(false)).annotate({
        description: 'Also those that have a value, also where a person wrote it',
      }),
    },
    answer: Schema.Struct({ asked: int, usedToday: int, mostADay: int }),
    run: Effect.fnUntraced(function* ({ base, field: name, records, all, ...asked }, actor) {
      const now = yield* (yield* Bases).open(actor, base, 'editor'),
        found = yield* orRefuse(findRecords(now.base, { ...asked, ids: records })),
        field = yield* orRefuse(find('field', found.table.fields, name)),
        wanted = found.rows.filter(({ values }) => all || values[field.id] === undefined).map(({ id }) => id)
      if (wanted.length === 0)
        return yield* refuse(
          'invalid',
          `${field.name} is blank in none of these ${found.rows.length} records. Send all to write it again`,
        )
      return yield* (yield* AiFields).run(actor, base, { table: found.table.id, field: field.id, records: wanted })
    }),
  }),
  act({
    name: 'ai_waiting',
    description: 'Which records wait for AI, what went wrong in others, and how much of the limit for today is used.',
    scope: 'read',
    path: '/bases/:base/ai',
    input: { base },
    answer: Schema.Struct({
      ...{ isOn: Schema.Boolean, usedToday: int, mostADay: int },
      fields: Schema.Array(
        Schema.Struct({
          ...{ table: Schema.String, field: Schema.String, waiting: Schema.Array(Schema.String) },
          problems: Schema.Array(Schema.Struct({ record: Schema.String, says: Schema.String })),
          trouble: optional(Schema.String),
        }),
      ),
    }),
    run: Effect.fnUntraced(function* ({ base }, actor) {
      return yield* (yield* AiFields).state(actor, base)
    }),
  }),
  act({
    name: 'cancel_ai',
    description: 'Take back what still waits for AI in one field, and clear its problems.',
    scope: 'write',
    path: '/bases/:base/ai/cancel',
    input: { base, table: ask.table, field, records },
    answer: Schema.Struct({ canceled: int }),
    run: Effect.fnUntraced(function* ({ base, ...asked }, actor) {
      return yield* (yield* AiFields).cancel(actor, base, asked)
    }),
  }),
] as const
