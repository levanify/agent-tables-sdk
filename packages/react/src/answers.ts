/** What the server answers. Fields that are not named here are left out, so a newer server can say more. */
import { appNames, base as baseShape, heldFile, roles } from '@agent-tables/engine'
import { dropping, withDefault } from '@agent-tables/engine/schema'
import { Schema } from 'effect'

export const named = Schema.Struct({ id: Schema.String, name: Schema.String })
/** Of an answer that says nothing more than that it worked. */
export const nothingMore = dropping({})
export const opened = Schema.Struct({
  title: Schema.String,
  role: Schema.Literals(roles),
  limited: Schema.Boolean.pipe(withDefault(false)),
  revision: Schema.Finite,
  base: baseShape,
})
export const mapTiles = Schema.Struct({ tiles: Schema.String, credit: Schema.optional(Schema.String) })
export const signedIn = Schema.Struct({
  person: Schema.NullOr(named),
  sendTo: Schema.Array(Schema.String).pipe(withDefault([])),
  canMail: Schema.Boolean.pipe(withDefault(false)),
  /** No limit is known without it. */
  mostInFile: Schema.Number.pipe(withDefault(Number.POSITIVE_INFINITY)),
  maps: Schema.optional(mapTiles),
})
export const keptFile = Schema.Struct({ file: heldFile })
export const known = Schema.Struct({
  people: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.String, gone: Schema.optional(Schema.Literal(true)) }),
  ),
})
export const saved = Schema.Struct({ change: Schema.Unknown })
export const refused = Schema.Struct({ message: Schema.String })
export const ran = Schema.Struct({
  runs: Schema.Array(
    Schema.Struct({
      at: Schema.String,
      workflow: Schema.String,
      records: Schema.Finite,
      problem: Schema.NullOr(Schema.String),
      took: Schema.NullOr(Schema.Finite).pipe(withDefault(null)),
      waiting: Schema.Finite.pipe(withDefault(0)),
      steps: Schema.Array(
        Schema.Struct({
          says: Schema.String,
          waiting: Schema.optional(Schema.Finite),
          problem: Schema.optional(Schema.String),
          again: Schema.optional(Schema.String),
        }),
      ).pipe(withDefault([])),
    }),
  ),
})
export const secrets = Schema.Struct({
  webhooks: Schema.Array(Schema.Struct({ workflow: Schema.String, created: Schema.String })),
  headers: Schema.Array(Schema.Struct({ host: Schema.String, name: Schema.String })),
  connections: Schema.Array(
    Schema.Struct({ name: Schema.String, app: Schema.Literals(appNames), host: Schema.String }),
  ).pipe(withDefault([])),
})
export const scriptAnswers = Schema.Struct({
  answers: Schema.Array(
    Schema.Union([Schema.Struct({ output: Schema.Json }), Schema.Struct({ problem: Schema.String })]),
  ),
})
export const changeHooks = Schema.Struct({
  hooks: Schema.Array(
    Schema.Struct({
      hook: Schema.String,
      host: Schema.String,
      table: Schema.optional(Schema.String),
      addedBy: Schema.String,
      waiting: Schema.Finite,
      problem: Schema.optional(Schema.String),
      stopped: Schema.optional(Schema.String),
    }),
  ),
})
export const passwords = Schema.Struct({ forms: Schema.Array(Schema.Struct({ form: Schema.String })) })
export const recordHistory = Schema.Struct({
  changes: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      revision: Schema.Finite,
      at: Schema.String,
      by: Schema.String,
      byName: Schema.String,
      via: Schema.Literals(['web', 'agent', 'form', 'workflow', 'ai', 'sync']),
      says: Schema.String,
      what: Schema.Literals(['added', 'changed', 'deleted']),
      fields: Schema.Array(Schema.Struct({ field: Schema.String, before: Schema.String, after: Schema.String })),
    }),
  ),
  next: Schema.optional(Schema.Finite),
})
export const trashItem = Schema.Struct({
  item: Schema.String,
  kind: Schema.Literals(['table', 'record', 'field', 'view']),
  name: Schema.String,
  table: Schema.String.pipe(withDefault('')),
  byName: Schema.String,
  at: Schema.String,
})
export const trash = Schema.Struct({
  items: Schema.Array(trashItem),
  count: Schema.Finite,
  next: Schema.optional(Schema.Finite),
})
export const cameBack = Schema.Struct({ change: Schema.Unknown, missing: Schema.Array(Schema.String) })
export const viewLink = Schema.Struct({
  id: Schema.String,
  table: Schema.String,
  view: Schema.String,
  name: Schema.String,
  address: Schema.optional(Schema.String),
  embed: Schema.optional(Schema.String),
  hasPassword: Schema.Boolean,
  ends: Schema.optional(Schema.String),
  csv: Schema.Boolean,
  madeBy: Schema.String,
  problem: Schema.optional(Schema.String),
})
export const syncState = Schema.Struct({
  table: Schema.String,
  kind: Schema.Literals(['view', 'csv']),
  keeps: Schema.Boolean,
  updated: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
  setUpBy: Schema.optional(Schema.String),
  minutes: Schema.optional(Schema.Finite),
})
export const onePass = Schema.Struct({ pass: Schema.String })
export const pressed = Schema.Struct({ problem: Schema.NullOr(Schema.String) })
export const madeWebhook = Schema.Struct({ address: Schema.String })
export const viewLinks = Schema.Struct({ links: Schema.Array(viewLink) })
export const syncStates = Schema.Struct({ syncs: Schema.Array(syncState) })
export const syncBases = Schema.Struct({
  bases: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
})
export const syncTables = Schema.Struct({
  tables: Schema.Array(Schema.Struct({ ...named.fields, views: Schema.Array(named) })),
})
export const madeTable = Schema.Struct({ table: Schema.String })
export const aiAnswer = Schema.Struct({
  isOn: Schema.Boolean,
  usedToday: Schema.Finite,
  mostADay: Schema.Finite,
  fields: Schema.Array(
    Schema.Struct({
      table: Schema.String,
      field: Schema.String,
      waiting: Schema.Array(Schema.String),
      trouble: Schema.optional(Schema.String),
      problems: Schema.Array(Schema.Struct({ record: Schema.String, says: Schema.String })),
    }),
  ),
})
export type AiAnswer = typeof aiAnswer.Type
