/** What several actions take. */
import { filterInput } from '@agent-tables/engine'
import { z } from 'zod'

export const base = z.string().describe('The ID of a base, a_...')
export const revision = z.int().nonnegative()
export const title = z.string().trim().min(1).max(200)
export const changeId = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .describe('Your own ID for this change. The same request sent twice with the same one happens once')
export const ask = {
  base,
  table: z.string().describe('The ID or name of a table'),
  view: z.string().optional().describe('Only what this view shows, in its order'),
  filter: filterInput.optional(),
  search: z.string().max(200).optional().describe('Text to look for in any field'),
}
export const record = z.string().describe('The ID of a record, r_...')
