/** What several actions take. */
import { filterInput } from '@agent-tables/engine'
import { int, text, trimmedText } from '@agent-tables/engine/schema'
import { Schema } from 'effect'

export const base = Schema.String.annotate({ description: 'The ID of a base, a_...' })
export const revision = int.check(Schema.isGreaterThanOrEqualTo(0))
export const title = trimmedText(200, 1)
export const changeId = Schema.optional(text(100, 1)).annotate({
  description: 'Your own ID for this change. The same request sent twice with the same one happens once',
})
export const ask = {
  base,
  table: Schema.String.annotate({ description: 'The ID or name of a table' }),
  view: Schema.optional(Schema.String).annotate({ description: 'Only what this view shows, in its order' }),
  filter: Schema.optional(filterInput),
  search: Schema.optional(text(200)).annotate({ description: 'Text to look for in any field' }),
}
export const record = Schema.String.annotate({ description: 'The ID of a record, r_...' })
