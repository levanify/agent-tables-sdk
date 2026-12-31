/** What goes with the records of a base: files, CSV, AI fields and watching. */
import { sizeText } from '@agent-tables/engine'
import { list } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { orRefuse, TooLarge } from '../../data/refusals.ts'
import { csvOf } from '../../rules/csv.ts'
import { headersFor } from '../../rules/files.ts'
import { AiFields } from '../../services/ai.ts'
import { Bases } from '../../services/bases.ts'
import { Catalog } from '../../services/catalog.ts'
import { Files } from '../../services/files.ts'
import { Inbox } from '../../services/inbox.ts'
import { Csv, forPerson, type Given, Kept } from './asking.ts'

const records = list(Schema.String, 50_000, 1)
const cells = { table: Schema.String, field: Schema.String }
const text = Schema.optional(Schema.String)

export const oneFile = (most: number) => ({
  most,
  refusal: new TooLarge({ message: `A file takes at most ${sizeText(most)}` }),
})
/** Headers hold no letters beyond ASCII, so the name comes percent-encoded. */
export function nameIn(header: Given['header']): string {
  const name = header('X-File-Name') ?? ''
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

export const recordAsks = [
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/watch',
    body: Schema.Struct({ table: Schema.String, record: Schema.String, on: Schema.Boolean }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* Inbox).watch(actor, id, body)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/ai',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      return yield* (yield* AiFields).state(actor, id)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/ai',
    body: Schema.Struct({ ...cells, records }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* AiFields).run(actor, id, body)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/ai/cancel',
    body: Schema.Struct({ ...cells, records: Schema.optional(records) }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* AiFields).cancel(actor, id, body)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/tables/:table/csv',
    query: Schema.Struct({ view: text }),
    run: Effect.fnUntraced(function* ({ params: { id, table }, query }, actor) {
      const now = yield* (yield* Bases).open(actor, id)
      return new Csv({ name: 'table.csv', text: yield* orRefuse(csvOf(now.base, table, query.view)) })
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/files',
    // Whoever may not add one is told so before it is read.
    first: ({ params: { id } }, actor) => Effect.flatMap(Bases, (bases) => bases.access(actor, id, 'commenter')),
    limit: Effect.map(Files, ({ limits }) => oneFile(limits.file)),
    run: Effect.fnUntraced(function* ({ params: { id }, header, sent }, actor) {
      return { file: yield* (yield* Catalog).addFile(actor, id, nameIn(header), sent.bytes) }
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/files/:file',
    query: Schema.Struct({ name: text, download: text }),
    run: Effect.fnUntraced(function* ({ params: { id, file }, query }, actor) {
      const files = yield* Files,
        kept = yield* (yield* Bases).readFile(actor, id, file),
        // A record may call the file something else than it was called when it was added.
        { name = kept.file.name, download } = query,
        headers = headersFor(kept.file, name, download !== undefined)
      return new Kept({ print: kept.hash, headers, content: files.content(kept) })
    }),
  }),
] as const
