/** What people without an account reach: forms, shared views, and webhooks with a secret of their own. */
import { sizeText } from '@agent-tables/engine'
import { loosely, text } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { broken } from '../actions/action.ts'
import { Site } from '../actions/site.ts'
import { headersFor } from '../rules/files.ts'
import { Automation } from '../services/automation.ts'
import { Crowd } from '../services/crowd.ts'
import { Files } from '../services/files.ts'
import type { Door } from '../services/forms.ts'
import { Forms } from '../services/forms.ts'
import { ViewLinks } from '../services/view-links.ts'
import {
  checked,
  csvFile,
  done,
  held,
  json,
  keepable,
  nameSent,
  no,
  on,
  parsed,
  part,
  type Question,
} from './answers.ts'
import { visitorOf } from './visitors.ts'

const kilobyte = 1024
/** Fields that are not known are left out. */
const bodyIn = <T>(content: string, shape: Schema.ConstraintDecoder<T>) =>
  Effect.flatMap(parsed(content), (given) => checked(loosely(shape)(given)))
const visitor = (ask: Question) => Effect.map(Site, ({ proxies }) => visitorOf(ask, proxies))

/** The door that a visitor stands at. Whom the base of the form can name has to be known before. */
const door = Effect.fnUntraced(function* (ask: Question): Effect.fn.Return<Door, DoorFails, Crowd> {
  const base = part(ask, 'base')
  yield* (yield* Crowd).load(base)
  return { base, form: part(ask, 'form'), pass: ask.header('X-Form-Pass') ?? '' }
})
type DoorFails = Effect.Error<ReturnType<Crowd['Service']['load']>>
const little = 0.01 * kilobyte * kilobyte

export const formRoutes = [
  on(
    'GET',
    '/api/forms/:base/:form',
    Effect.fnUntraced(function* (ask) {
      const forms = yield* Forms
      return json({ ...(yield* forms.open(yield* door(ask))), mostInFile: forms.mostInFile })
    }),
  ),
  on(
    'POST',
    '/api/forms/:base/:form/pass',
    Effect.fnUntraced(function* (ask) {
      const { base, form } = yield* door(ask),
        sent = yield* held(ask, little),
        { password } = yield* bodyIn(sent.text, Schema.Struct({ password: text(200) }))
      return json(yield* (yield* Forms).unlock(base, form, password, yield* visitor(ask)))
    }),
  ),
  on(
    'POST',
    '/api/forms/:base/:form/records',
    Effect.fnUntraced(function* (ask) {
      const at = yield* door(ask),
        sent = yield* held(ask, little),
        { field, search } = yield* bodyIn(sent.text, Schema.Struct({ field: Schema.String, search: text(200) }))
      return json(yield* (yield* Forms).search(at, field, search, yield* visitor(ask)))
    }),
  ),
  on('POST', '/api/forms/:base/:form/files/:field', (ask) =>
    Effect.scoped(
      Effect.gen(function* () {
        const forms = yield* Forms,
          at = yield* door(ask),
          field = part(ask, 'field'),
          said = ask.header('Content-Length')
        yield* forms.startUpload(at, field, said === undefined ? undefined : Number(said), yield* visitor(ask))
        const { bytes } = yield* held(ask, forms.mostInFile, `A file takes at most ${sizeText(forms.mostInFile)}`)
        return json({ file: yield* forms.addFile(at, field, nameSent(ask), bytes) })
      }),
    ),
  ),
  on(
    'POST',
    '/api/forms/:base/:form',
    Effect.fnUntraced(function* (ask) {
      const forms = yield* Forms,
        at = yield* door(ask)
      yield* forms.open(at)
      const sent = yield* held(ask, 2 * kilobyte * kilobyte),
        { answers } = yield* bodyIn(sent.text, Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Json) }))
      return yield* done(forms.submit(at, answers))
    }),
  ),
]

// The page sends the pass along, and an address of a file or a download has it in itself.
const passIn = ({ header, query }: Question) => header('X-View-Pass') ?? query.pass ?? ''
/** The token in the address is all that lets somebody in. */
export const viewRoutes = [
  on(
    'GET',
    '/api/views/:token',
    Effect.fnUntraced(function* (ask) {
      const { print, text } = yield* (yield* ViewLinks).read(part(ask, 'token'), passIn(ask))
      const headers = {
        'Cache-Control': 'private, no-cache',
        Vary: 'X-View-Pass',
        'Content-Type': 'application/json',
      }
      return yield* keepable(ask, print, headers, Effect.succeed(text))
    }),
  ),
  on(
    'POST',
    '/api/views/:token/open',
    Effect.fnUntraced(function* (ask) {
      const sent = yield* Effect.result(held(ask, 4 * kilobyte))
      // Nobody types so much. It was always answered so, and not with the size.
      if (sent._tag === 'Failure') return no(broken)
      const { password } = yield* bodyIn(sent.success.text, Schema.Struct({ password: text(200) }))
      return json(yield* (yield* ViewLinks).open(part(ask, 'token'), password, yield* visitor(ask)))
    }),
  ),
  on(
    'GET',
    '/api/views/:token/csv',
    Effect.fnUntraced(function* (ask) {
      return csvFile(yield* (yield* ViewLinks).csv(part(ask, 'token'), passIn(ask)), 'view.csv')
    }),
  ),
  on(
    'GET',
    '/api/views/:token/files/:file',
    Effect.fnUntraced(function* (ask) {
      const files = yield* Files,
        kept = yield* (yield* ViewLinks).file(part(ask, 'token'), passIn(ask), part(ask, 'file')),
        headers = headersFor(kept.file, kept.file.name, ask.query.download !== undefined)
      return yield* keepable(ask, kept.hash, headers, files.content(kept))
    }),
  ),
]

/** Sets off a workflow from outside. The secret is in the address, or in a header where the caller can set one. */
export const hookRoute = on(
  'POST',
  '/v1/hooks/:base/:workflow/:secret?',
  Effect.fnUntraced(function* (ask) {
    const { text } = yield* held(ask, 256 * kilobyte, 'A webhook takes at most 256 kB'),
      automation = yield* Automation,
      [base, workflow] = [part(ask, 'base'), part(ask, 'workflow')],
      bearer = /^Bearer (.+)$/.exec(ask.header('Authorization') ?? '')?.[1]
    yield* automation.opens(base, workflow, ask.params.secret ?? bearer ?? '')
    const data = text.trim() === '' ? {} : yield* bodyIn(text, Schema.Json)
    return yield* done(automation.call(base, workflow, data))
  }),
)
