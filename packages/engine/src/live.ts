import { Schema } from 'effect'
import { type Change, change, rawEdit } from './change.ts'
import { roles } from './refusal.ts'
import { byTag, int, list, text, trimmedText, withDefault } from './schema.ts'

const changeId = text(100, 8),
  session = text(100, 8)
/** What a page sends: named edits, worked out again by the server. */
export const sentChange = Schema.Struct({
  changeId,
  baseRevision: int.check(Schema.isGreaterThanOrEqualTo(0)),
  session,
  says: trimmedText(300, 1),
  edits: list(rawEdit, 1_000, 1),
})
export const sentUndo = Schema.Struct({ changeId, session, undoes: text(100) })
const personHere = Schema.Struct({ id: Schema.String, name: Schema.String })
export type PersonHere = typeof personHere.Type
export const liveEvent = byTag('kind', [
  Schema.Struct({ kind: Schema.Literal('changed'), change }),
  Schema.Struct({ kind: Schema.Literal('people'), people: Schema.Array(personHere) }),
  Schema.Struct({
    kind: Schema.Literal('base'),
    title: Schema.String,
    role: Schema.Literals(roles),
    /** Whether some of the base is not theirs to see or change. */
    limited: Schema.Boolean.pipe(withDefault(false)),
  }),
  /** What this person sees has become something else, or it is not known what they missed. The page loads it again. */
  Schema.Struct({ kind: Schema.Literal('anew'), revision: int }),
  /** The records of this base that the person watches, as t_.../r_.... All of them, each time. */
  Schema.Struct({ kind: Schema.Literal('watching'), records: Schema.Array(Schema.String) }),
  /** The person was told something, or has read it, in whichever base. */
  Schema.Struct({ kind: Schema.Literal('inbox') }),
  /** Something else waits for AI now. Who shows that asks for it anew. */
  Schema.Struct({ kind: Schema.Literal('ai') }),
  Schema.Struct({ kind: Schema.Literal('closed'), why: Schema.Literals(['deleted', 'no_access', 'signed_out']) }),
])
export type LiveEvent =
  { readonly kind: 'changed'; readonly change: Change } | Exclude<typeof liveEvent.Type, { kind: 'changed' }>
