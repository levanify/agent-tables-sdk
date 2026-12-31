/** What people without an account reach: forms, shared views, and webhooks with a secret of their own. */
import { text } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { TooLarge } from '../../data/refusals.ts'
import { headersFor } from '../../rules/files.ts'
import { Automation } from '../../services/automation.ts'
import { Files } from '../../services/files.ts'
import { type Door, Forms } from '../../services/forms.ts'
import { ViewLinks } from '../../services/view-links.ts'
import { broken } from '../action.ts'
import { known, parsed } from '../reading.ts'
import { gather } from '../who.ts'
import { Csv, forVisitor, type Given, Kept, together } from './asking.ts'
import { nameIn, oneFile } from './records.ts'

const kilobyte = 1024
const atMost = (most: number, refusal?: TooLarge | typeof broken) =>
  Effect.succeed({ most, ...(refusal === undefined ? {} : { refusal }) })
const little = atMost(0.01 * kilobyte * kilobyte)

interface AtForm {
  readonly params: { readonly base: string; readonly form: string }
  readonly header: Given['header']
}
/** The door that a visitor stands at. */
const door = ({ params: { base, form }, header }: AtForm): Door => ({ base, form, pass: header('X-Form-Pass') ?? '' })
/** Whom the base of the form can name has to be known before anything else. */
const gathered = ({ params: { base } }: AtForm) => gather(base)

const formAsks = [
  forVisitor({
    method: 'GET',
    path: '/api/forms/:base/:form',
    first: gathered,
    run: Effect.fnUntraced(function* (asked) {
      const forms = yield* Forms
      return { ...(yield* forms.open(door(asked))), mostInFile: forms.mostInFile }
    }),
  }),
  forVisitor({
    method: 'POST',
    path: '/api/forms/:base/:form/pass',
    first: gathered,
    limit: little,
    body: Schema.Struct({ password: text(200) }),
    run: Effect.fnUntraced(function* ({ params: { base, form }, body }, visitor) {
      return yield* (yield* Forms).unlock(base, form, body.password, visitor)
    }),
  }),
  forVisitor({
    method: 'POST',
    path: '/api/forms/:base/:form/records',
    first: gathered,
    limit: little,
    body: Schema.Struct({ field: Schema.String, search: text(200) }),
    run: Effect.fnUntraced(function* (asked, visitor) {
      return yield* (yield* Forms).search(door(asked), asked.body.field, asked.body.search, visitor)
    }),
  }),
  forVisitor({
    method: 'POST',
    path: '/api/forms/:base/:form/files/:field',
    first: Effect.fnUntraced(function* (at, visitor) {
      const said = at.header('Content-Length'),
        size = said === undefined ? undefined : Number(said)
      yield* gathered(at)
      yield* (yield* Forms).startUpload(door(at), at.params.field, size, visitor)
    }),
    limit: Effect.map(Forms, ({ mostInFile }) => oneFile(mostInFile)),
    run: Effect.fnUntraced(function* (asked) {
      const { params, header, sent } = asked
      return { file: yield* (yield* Forms).addFile(door(asked), params.field, nameIn(header), sent.bytes) }
    }),
  }),
  forVisitor({
    method: 'POST',
    path: '/api/forms/:base/:form',
    first: Effect.fnUntraced(function* (at) {
      yield* gathered(at)
      yield* (yield* Forms).open(door(at))
    }),
    limit: atMost(2 * kilobyte * kilobyte),
    body: Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Json) }),
    run: Effect.fnUntraced(function* (asked) {
      yield* (yield* Forms).submit(door(asked), asked.body.answers)
    }),
  }),
] as const

const optional = Schema.optional(Schema.String)
const withPass = Schema.Struct({ pass: optional })
interface AtView {
  readonly header: Given['header']
  readonly query: { readonly pass?: string | undefined }
}
// The page sends the pass along, and an address of a file or a download has it in itself.
const passIn = ({ header, query }: AtView) => header('X-View-Pass') ?? query.pass ?? ''
/** The token in the address is all that lets somebody in. */
const viewAsks = [
  forVisitor({
    method: 'GET',
    path: '/api/views/:token',
    query: withPass,
    run: Effect.fnUntraced(function* (asked) {
      const { print, text } = yield* (yield* ViewLinks).read(asked.params.token, passIn(asked))
      const headers = {
        'Cache-Control': 'private, no-cache',
        Vary: 'X-View-Pass',
        'Content-Type': 'application/json',
      }
      return new Kept({ print, headers, content: Effect.succeed(text) })
    }),
  }),
  forVisitor({
    method: 'POST',
    path: '/api/views/:token/open',
    // Nobody types so much. It was always answered so, and not with the size.
    limit: atMost(4 * kilobyte, broken),
    body: Schema.Struct({ password: text(200) }),
    run: Effect.fnUntraced(function* ({ params, body }, visitor) {
      return yield* (yield* ViewLinks).open(params.token, body.password, visitor)
    }),
  }),
  forVisitor({
    method: 'GET',
    path: '/api/views/:token/csv',
    query: withPass,
    run: Effect.fnUntraced(function* (asked) {
      return new Csv({
        name: 'view.csv',
        text: yield* (yield* ViewLinks).csv(asked.params.token, passIn(asked)),
      })
    }),
  }),
  forVisitor({
    method: 'GET',
    path: '/api/views/:token/files/:file',
    query: Schema.Struct({ pass: optional, download: optional }),
    run: Effect.fnUntraced(function* (asked) {
      const { params, query } = asked,
        files = yield* Files,
        kept = yield* (yield* ViewLinks).file(params.token, passIn(asked), params.file),
        headers = headersFor(kept.file, kept.file.name, query.download !== undefined)
      return new Kept({ print: kept.hash, headers, content: files.content(kept) })
    }),
  }),
] as const
export const visitorAsks = together(...formAsks, ...viewAsks)

/** Sets off a workflow from outside. The secret is in the address, or in a header where the caller can set one. */
export const hookAsk = forVisitor({
  method: 'POST',
  path: '/v1/hooks/:base/:workflow/:secret?',
  limit: atMost(256 * kilobyte, new TooLarge({ message: 'A webhook takes at most 256 kB' })),
  run: Effect.fnUntraced(function* ({ params, header, sent }) {
    const { base, workflow, secret } = params,
      automation = yield* Automation,
      bearer = /^Bearer (.+)$/.exec(header('Authorization') ?? '')?.[1]
    // The secret comes before what was sent, so a stranger does not hear what is wrong with that.
    yield* automation.opens(base, workflow, secret || (bearer ?? ''))
    const data = sent.text.trim() === '' ? {} : yield* known(Schema.Json, yield* parsed(sent.text))
    yield* automation.call(base, workflow, data)
  }),
})
