/** AI fields. */
import { find, findRecords, isRefusal, refuse } from '@agent-tables/engine'
import { list, withDefault } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { action } from '../action.ts'
import { ask, base } from './inputs.ts'

const field = Schema.String.annotate({ description: 'The ID or name of a field that has "ai"' })

export const aiActions = [
  action(
    {
      name: 'run_ai_field',
      says: 'Have AI write an AI field, for the blank records unless you say otherwise. It runs in the background: ai_waiting shows how far it is.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/ai/run',
    },
    {
      ...ask,
      field,
      records: Schema.optional(list(Schema.String, 20_000, 1)).annotate({ description: 'Only these, by ID' }),
      all: Schema.Boolean.pipe(withDefault(false)).annotate({
        description: 'Also those that have a value, also where a person wrote it',
      }),
    },
    async ({ bases, aiFields }, actor, { base, field: name, records, all, ...asked }) => {
      const now = await bases.open(actor, base, 'editor')
      if (isRefusal(now)) return now
      const found = findRecords(now.base, { ...asked, ids: records })
      if (isRefusal(found)) return found
      const field = find('field', found.table.fields, name)
      if (isRefusal(field)) return field
      const wanted = found.rows.filter(({ values }) => all || values[field.id] === undefined).map(({ id }) => id)
      return wanted.length === 0
        ? refuse(
            'invalid',
            `${field.name} is blank in none of these ${found.rows.length} records. Send all to write it again`,
          )
        : await aiFields.run(actor, base, { table: found.table.id, field: field.id, records: wanted })
    },
  ),
  action(
    {
      name: 'ai_waiting',
      says: 'Which records wait for AI, what went wrong in others, and how much of the limit for today is used.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/ai',
    },
    { base },
    ({ aiFields }, actor, { base }) => aiFields.state(actor, base),
  ),
  action(
    {
      name: 'cancel_ai',
      says: 'Take back what still waits for AI in one field, and clear its problems.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/ai/cancel',
    },
    {
      base,
      table: ask.table,
      field,
      records: Schema.optional(list(Schema.String, 20_000, 1)).annotate({ description: 'Only these, by ID' }),
    },
    ({ aiFields }, actor, { base, ...asked }) => aiFields.cancel(actor, base, asked),
  ),
] as const
