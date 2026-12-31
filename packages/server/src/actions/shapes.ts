/** What several actions give back. */
import { heldFile } from '@agent-tables/engine'
import { int, keeping, list, text } from '@agent-tables/engine/schema'
import { Schema } from 'effect'

/** An object of which only these fields are promised, because what else is in it depends on the base. */
export const about = keeping
/** What a base is made of, in names. It grows with each kind of field, view or step. */
export const part = Schema.Record(Schema.String, Schema.Unknown)
export const parts = Schema.Array(part)
export const optional = Schema.optional
/** The name that a base calls a file by can be any text, as `heldFile` gives it. */
export const file = Schema.Struct({ ...heldFile.fields, name: Schema.String })
export const newBase = Schema.Struct({ base: Schema.String, revision: int, address: Schema.String })
/** The places in the trash that somebody wants back. */
export const trashItems = list(text(200), 1_000, 1)
/** One change that was saved. */
export const changed = { revision: int, change: Schema.String }
/** What `save` gives. */
export const saved = {
  ...changed,
  /** IDs of everything that is new. */
  made: Schema.Array(Schema.String),
  /** How many records, where there are too many to name each. */
  madeRecords: optional(int),
  note: optional(Schema.String),
}
export const row = Schema.Struct({
  id: Schema.String,
  /** Days behind the plan of the view. */
  slipped: optional(int),
  values: part,
  comments: optional(int),
})
export const named = Schema.Struct({ id: Schema.String, name: Schema.String })
