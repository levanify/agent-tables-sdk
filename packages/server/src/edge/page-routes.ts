/** What the pages ask, for people who are signed in. */
import { answerSharing, People } from '@agent-access/client/effect'
import type { Refusal } from '@agent-kit/product/effect'
import { inboxSettings, roles, sentChange, sentUndo, sizeText } from '@agent-tables/engine'
import { int, list, loosely, text, trimmedText } from '@agent-tables/engine/schema'
import { Effect, Schema, SchemaGetter } from 'effect'
import { outward } from '../actions/action.ts'
import { trashItems } from '../actions/shapes.ts'
import { Site } from '../actions/site.ts'
import { orRefuse, refuse } from '../data/refusals.ts'
import { csvOf } from '../rules/csv.ts'
import { headersFor } from '../rules/files.ts'
import { personOf } from '../rules/people.ts'
import { AiFields } from '../services/ai.ts'
import { Automation } from '../services/automation.ts'
import { Bases } from '../services/bases.ts'
import { Catalog } from '../services/catalog.ts'
import { Changes } from '../services/changes.ts'
import { Crowd } from '../services/crowd.ts'
import { Files } from '../services/files.ts'
import { Inbox } from '../services/inbox.ts'
import {
  again,
  body,
  checked,
  csvFile,
  done,
  held,
  json,
  keepable,
  nameSent,
  on,
  part,
  type Question,
  Sent,
  sentJson,
} from './answers.ts'
import { Person } from './doors.ts'

const title = trimmedText(200, 1),
  organization = Schema.optional(text(100))
const { undoes: _undoes, ...rest } = sentUndo.fields
const aiAsked = Schema.Struct({ table: Schema.String, field: Schema.String, records: list(Schema.String, 50_000, 1) })
/** A revision in a query, a header or a body, where it can be text. */
const revision = Schema.Unknown.pipe(
  Schema.decodeTo(int.check(Schema.isGreaterThanOrEqualTo(0)), {
    decode: SchemaGetter.transform(Number),
    encode: SchemaGetter.passthrough(),
  }),
)
export const revisionIn = (given: unknown) => checked(loosely(revision)(given))
const beforeIn = ({ query }: Question) => (query.before === undefined ? Effect.undefined : revisionIn(query.before))
export const base = (ask: Question) => part(ask, 'id')

/** What a page hears before anybody is signed in. */
export const meRoute = on(
  'GET',
  '/api/me',
  Effect.fnUntraced(function* ({ request }) {
    const people = yield* People,
      { sendTo, canMail } = yield* Automation,
      { limits } = yield* Files,
      { maps } = yield* Site
    const identity = yield* people.who(request),
      isKnown = identity !== null
    return json({
      person: isKnown ? personOf(identity).person : null,
      organizations: isKnown ? identity.organizations.map(({ id, name }) => ({ id, name })) : [],
      isAlone: people.kind === 'me',
      sendTo: isKnown ? sendTo : [],
      canMail: isKnown && canMail,
      mostInFile: limits.file,
      ...(maps === undefined ? {} : { maps }),
    })
  }),
)
/** The person themselves. */
export const personRoutes = [
  on(
    'GET',
    '/api/connecting',
    Effect.fnUntraced(function* () {
      return json(yield* (yield* People).connecting((yield* Person).identity))
    }),
  ),
  on(
    'GET',
    '/api/inbox',
    Effect.fnUntraced(function* ({ query }) {
      const inbox = yield* Inbox
      return json(yield* inbox.list(yield* Person, { after: yield* revisionIn(query.after ?? 0) }))
    }),
  ),
  on(
    'POST',
    '/api/inbox/read',
    Effect.fnUntraced(function* () {
      const { ids } = yield* body(Schema.Struct({ ids: Schema.optional(list(text(100), 1_000)) }))
      yield* (yield* Inbox).read((yield* Person).person.id, ids)
      return json({})
    }),
  ),
  on(
    'GET',
    '/api/inbox/settings',
    Effect.fnUntraced(function* () {
      const inbox = yield* Inbox
      return json({ ...(yield* inbox.settings((yield* Person).person.id)), sendsMail: inbox.sendsMail })
    }),
  ),
  on(
    'POST',
    '/api/inbox/settings',
    Effect.fnUntraced(function* () {
      yield* (yield* Inbox).change((yield* Person).person.id, yield* body(inboxSettings))
      return json({})
    }),
  ),
]

/** Whoever may not share hears it in the words of `<agent-share>`. */
const sorry = ({ code, message, status }: Refusal) => json({ error: { code, message } }, status)
const sharing = Effect.fnUntraced(function* (ask: Question) {
  const actor = yield* Person,
    bases = yield* Bases,
    catalog = yield* Catalog,
    { origin } = yield* Site,
    id = base(ask)
  const role = yield* bases.access(actor, id),
    inside = yield* bases.organization(id)
  if (inside === null)
    return yield* refuse('not_allowed', 'This base belongs to nobody but you. Copy it into an organization to share')
  const item = {
    ...{ name: yield* bases.title(id), url: `${origin}/#${id}`, organization: inside, publicly: false },
    roles: role === 'owner' ? roles : [],
    list: bases.shares(id),
    put: (...given: Parameters<Shared['put']>) => catalog.share(id, ...given),
    remove: (...given: Parameters<Shared['remove']>) => catalog.unshare(id, ...given),
  }
  return { item, actor, id }
})
type Shared = Parameters<typeof answerSharing>[3]

/** Bases, what is in them, and who may open them. */
export const baseRoutes = [
  on(
    'GET',
    '/api/bases',
    Effect.fnUntraced(function* () {
      const bases = yield* Bases,
        actor = yield* Person
      return json({ bases: yield* bases.list(actor), deleted: yield* bases.deleted(actor) })
    }),
  ),
  on(
    'POST',
    '/api/bases',
    Effect.fnUntraced(function* () {
      const asked = yield* body(Schema.Struct({ title, organization }))
      const id = yield* (yield* Catalog).create(yield* Person, asked.title, { organization: asked.organization })
      return json({ id })
    }),
  ),
  on(
    'POST',
    '/api/bases/import',
    Effect.fnUntraced(function* ({ query }) {
      const file = yield* sentJson,
        organization = yield* checked(loosely(Schema.UndefinedOr(text(100)))(query.organization))
      return json({ id: yield* (yield* Catalog).createFrom(yield* Person, file, { organization }) })
    }),
  ),
  on(
    'GET',
    '/api/bases/:id',
    Effect.fnUntraced(function* (ask) {
      const bases = yield* Bases,
        { base: whole, ...now } = yield* bases.open(yield* Person, base(ask)),
        { people: _people, ...saved } = whole
      return json({ title: yield* bases.title(base(ask)), ...now, base: saved })
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/people',
    Effect.fnUntraced(function* (ask) {
      const bases = yield* Bases
      yield* bases.access(yield* Person, base(ask))
      return json({ people: yield* bases.people(base(ask)) })
    }),
  ),
  on(
    'PATCH',
    '/api/bases/:id',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* body(Schema.Struct({ title }))
      return yield* done((yield* Catalog).rename(yield* Person, base(ask), asked.title))
    }),
  ),
  on(
    'DELETE',
    '/api/bases/:id',
    Effect.fnUntraced(function* (ask) {
      return yield* done((yield* Catalog).remove(yield* Person, base(ask)))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/bring-back',
    Effect.fnUntraced(function* (ask) {
      return yield* done((yield* Catalog).bringBack(yield* Person, base(ask)))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/duplicate',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* body(Schema.Struct({ title }))
      return json({ id: yield* (yield* Catalog).duplicate(yield* Person, base(ask), asked.title) })
    }),
  ),
  /** For `<agent-share>`. */
  on(
    ['GET', 'POST', 'DELETE'],
    '/api/bases/:id/sharing',
    Effect.fnUntraced(function* (ask) {
      const found = yield* outward(sharing(ask)).pipe(Effect.catch((error) => Effect.succeed(sorry(error))))
      if (found instanceof Response) return found
      const { item, actor, id } = found
      const reply = yield* answerSharing(yield* People, again(ask, yield* Sent), actor.identity, item)
      if (ask.request.method !== 'GET') yield* (yield* Crowd).load(id)
      return reply
    }),
  ),
]

/** Changes of a base, what came before them, and what was deleted. */
export const changeRoutes = [
  on(
    'POST',
    '/api/bases/:id/changes',
    Effect.fnUntraced(function* (ask) {
      const sent = yield* body(sentChange)
      return json({ change: yield* (yield* Changes).edit(yield* Person, base(ask), sent) })
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/undo',
    Effect.fnUntraced(function* (ask) {
      const sent = yield* body(sentUndo)
      return json({ change: yield* (yield* Changes).undo(yield* Person, base(ask), sent) })
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/history',
    Effect.fnUntraced(function* (ask) {
      const before = yield* beforeIn(ask)
      return json({ changes: yield* (yield* Bases).history(yield* Person, base(ask), before) })
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/tables/:table/records/:record/history',
    Effect.fnUntraced(function* (ask) {
      const asked = { table: part(ask, 'table'), record: part(ask, 'record'), before: yield* beforeIn(ask) }
      return json(yield* (yield* Bases).recordHistory(yield* Person, base(ask), asked))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/trash',
    Effect.fnUntraced(function* (ask) {
      const after = yield* revisionIn(ask.query.after ?? 0)
      return json(yield* (yield* Changes).trash(yield* Person, base(ask), after))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/trash',
    Effect.fnUntraced(function* (ask) {
      const sent = yield* body(Schema.Struct({ ...rest, items: trashItems }))
      return json(yield* (yield* Changes).bringBackFromTrash(yield* Person, base(ask), sent))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/restore',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* body(Schema.Struct({ revision, changeId: text(100, 8) })),
        change = yield* (yield* Changes).restore(yield* Person, base(ask), asked.revision, asked.changeId)
      return json({ change })
    }),
  ),
]

/** Files, CSV, AI and watching. */
export const recordRoutes = [
  on(
    'POST',
    '/api/bases/:id/watch',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* body(Schema.Struct({ table: Schema.String, record: Schema.String, on: Schema.Boolean }))
      return json(yield* (yield* Inbox).watch(yield* Person, base(ask), asked))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/ai',
    Effect.fnUntraced(function* (ask) {
      return json(yield* (yield* AiFields).state(yield* Person, base(ask)))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/ai',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* body(aiAsked)
      return json(yield* (yield* AiFields).run(yield* Person, base(ask), asked))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/ai/cancel',
    Effect.fnUntraced(function* (ask) {
      const { records } = aiAsked.fields,
        asked = yield* body(Schema.Struct({ ...aiAsked.fields, records: Schema.optional(records) }))
      return json(yield* (yield* AiFields).cancel(yield* Person, base(ask), asked))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/tables/:table/csv',
    Effect.fnUntraced(function* (ask) {
      const now = yield* (yield* Bases).open(yield* Person, base(ask))
      return csvFile(yield* orRefuse(csvOf(now.base, part(ask, 'table'), ask.query.view)), 'table.csv')
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/files',
    Effect.fnUntraced(function* (ask) {
      const actor = yield* Person,
        { limits } = yield* Files
      yield* (yield* Bases).access(actor, base(ask), 'commenter')
      const { bytes } = yield* held(ask, limits.file, `A file takes at most ${sizeText(limits.file)}`)
      return json({ file: yield* (yield* Catalog).addFile(actor, base(ask), nameSent(ask), bytes) })
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/files/:file',
    Effect.fnUntraced(function* (ask) {
      const files = yield* Files,
        kept = yield* (yield* Bases).readFile(yield* Person, base(ask), part(ask, 'file')),
        { name = kept.file.name, download } = ask.query
      // A record may call the file something else than it was called when it was added.
      const headers = headersFor(kept.file, name, download !== undefined)
      return yield* keepable(ask, kept.hash, headers, files.content(kept))
    }),
  ),
]
