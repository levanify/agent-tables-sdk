import { z } from 'zod'
import { type Change, change, rawEdit } from './change.ts'
import { roles } from './refusal.ts'

/** What a page sends: named edits, worked out again by the server. */
export const sentChange = z.object({
  changeId: z.string().min(8).max(100),
  baseRevision: z.int().nonnegative(),
  session: z.string().min(8).max(100),
  says: z.string().trim().min(1).max(300),
  edits: z.array(rawEdit).min(1).max(1_000),
})
export const sentUndo = sentChange.pick({ changeId: true, session: true }).extend({ undoes: z.string().max(100) })
const personHere = z.object({ id: z.string(), name: z.string() })
export type PersonHere = z.output<typeof personHere>
export const liveEvent = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('changed'), change }),
  z.object({ kind: z.literal('people'), people: z.array(personHere) }),
  z.object({
    kind: z.literal('base'),
    title: z.string(),
    role: z.enum(roles),
    /** Whether some of the base is not theirs to see or change. */
    limited: z.boolean().default(false),
  }),
  /** What this person sees has become something else, or it is not known what they missed. The page loads it again. */
  z.object({ kind: z.literal('anew'), revision: z.int() }),
  /** The records of this base that the person watches, as t_.../r_.... All of them, each time. */
  z.object({ kind: z.literal('watching'), records: z.array(z.string()) }),
  /** The person was told something, or has read it, in whichever base. */
  z.object({ kind: z.literal('inbox') }),
  /** Something else waits for AI now. Who shows that asks for it anew. */
  z.object({ kind: z.literal('ai') }),
  z.object({ kind: z.literal('closed'), why: z.enum(['deleted', 'no_access', 'signed_out']) }),
])
export type LiveEvent =
  { readonly kind: 'changed'; readonly change: Change } | Exclude<z.output<typeof liveEvent>, { kind: 'changed' }>
