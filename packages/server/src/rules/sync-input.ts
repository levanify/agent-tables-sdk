import { byTag, text, trimmedText, urlOf, whole } from '@agent-tables/engine/schema'
import { Schema } from 'effect'

/** What people and agents send to fill a table from elsewhere. */
export const minutes = whole(15, 1_440)
const address = urlOf(/^https?$/).check(Schema.isMaxCodePoints(2_000))
export const fromView = Schema.Struct({
  base: Schema.String.annotate({ description: 'The ID of another base that this person can open' }),
  table: Schema.String.annotate({ description: 'The ID or name of its table' }),
  view: Schema.String.annotate({
    description: 'The ID or name of the view. What it hides and filters out stays there',
  }),
}).annotate({ description: 'Fill the table from a view of another base' })
export const fromCsv = Schema.Struct({
  url: address.annotate({
    description: 'An address that gives CSV with headings in the first line. SEND_TO has to allow its host',
  }),
  match: Schema.optional(text(200, 1)).annotate({
    description: 'The column that tells the records apart. The first one if left out',
  }),
  minutes: Schema.optional(minutes).annotate({
    description: 'How often it is read, from 15 minutes to 1440, which is a day. 60 if left out',
  }),
}).annotate({ description: 'Fill the table from a CSV address' })
const partOfCsv = Schema.Struct({
  ...fromCsv.fields,
  url: Schema.optional(fromCsv.fields.url),
}).annotate({ description: 'Fill the table from a CSV address' })
export const syncAsked = {
  name: trimmedText(200, 1).annotate({ description: 'The name of the new table' }),
  view: Schema.optional(fromView),
  csv: Schema.optional(fromCsv),
  keeps: Schema.optional(Schema.Boolean).annotate({
    description: 'Keep records here that are gone there. They are deleted if left out',
  }),
}
export const syncChanged = {
  view: Schema.optional(fromView),
  csv: Schema.optional(partOfCsv),
  keeps: syncAsked.keeps,
}
/** Where exactly a table is filled from, as it is kept beside the base. */
export const origin = byTag('kind', [
  Schema.Struct({ kind: Schema.Literal('view'), base: Schema.String, table: Schema.String, view: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('csv'), url: Schema.String, match: Schema.optional(Schema.String), minutes }),
])
export type Origin = typeof origin.Type
