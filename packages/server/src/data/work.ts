/** What people set up for workflows and for programs that hear of changes, and what is noted while these are at work. */
import { appNames, reportKinds } from '@agent-tables/engine'
import { int, text, trimmedText, urlOf } from '@agent-tables/engine/schema'
import { Schema } from 'effect'

export const hookInput = {
  address: urlOf(/^https?$/)
    .check(Schema.isMaxCodePoints(2_000))
    .annotate({ description: 'Where reports are sent, with POST' }),
  table: Schema.optional(Schema.String).annotate({ description: 'The ID or name of a table. All tables without it' }),
  kinds: Schema.optional(Schema.Array(Schema.Literals(reportKinds)).check(Schema.isMinLength(1))).annotate({
    description: 'All of them without it',
  }),
}
export type HookInput = Schema.Struct.Type<typeof hookInput>
/** What a program wants to hear of. */
export const wanted = Schema.Struct({
  table: Schema.optional(Schema.String),
  kinds: Schema.Array(Schema.Literals(reportKinds)),
})

/** What somebody gives for a connection. Which parts it needs depends on the service. */
export const connectionInput = Schema.Struct({
  name: trimmedText(100, 1).annotate({ description: 'What steps call it, such as "Sales channel"' }),
  app: Schema.Literals(appNames),
  address: Schema.optional(text(2_000)).annotate({ description: 'The webhook URL, or the address of the site' }),
  account: Schema.optional(text(300)).annotate({ description: 'jira: the email address of the account' }),
  token: Schema.optional(text(4_000)).annotate({ description: 'jira, github, linear, notion: the token or key' }),
})
export type ConnectionInput = typeof connectionInput.Type
/** What is kept of it. */
export const connectionKept = Schema.Struct({
  address: Schema.String,
  account: Schema.optional(Schema.String),
  token: Schema.optional(Schema.String),
})

const request = Schema.Struct({
  method: Schema.String,
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  body: Schema.optional(Schema.String),
})
const letter = Schema.Struct({
  to: Schema.Union([Schema.Struct({ address: Schema.String }), Schema.Struct({ person: Schema.String })]),
  subject: Schema.String,
  text: Schema.String,
})
const posting = Schema.Struct({
  app: Schema.Literals(appNames),
  connection: Schema.String,
  fields: Schema.Record(Schema.String, Schema.String),
})
/** What waits to be sent. */
export const waiting = Schema.Union([request, letter, posting])
export type Waiting = typeof waiting.Type
export type Letter = typeof letter.Type
export type Posting = typeof posting.Type

/** What a step did. The last four are there for one that sends. */
export const noted = Schema.Struct({
  step: Schema.String,
  says: Schema.String,
  waiting: Schema.optional(int),
  sent: Schema.optional(int),
  problem: Schema.optional(Schema.String),
  /** When a send that failed is tried again. */
  again: Schema.optional(Schema.String),
})
export type Noted = typeof noted.Type
