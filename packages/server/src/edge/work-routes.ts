/** Workflows and what they reach, links to views, forms with a password, and tables that are filled from elsewhere. */
import { list, text } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { Site } from '../actions/site.ts'
import { syncAsked, syncChanged } from '../rules/sync-input.ts'
import { connectionInput } from '../rules/work.ts'
import { Automation } from '../services/automation.ts'
import { Forms, formPassword } from '../services/forms.ts'
import { Syncs } from '../services/syncs.ts'
import { linkSettings, ViewLinks } from '../services/view-links.ts'
import { body, done, exactBody, json, on, part } from './answers.ts'
import { Person } from './doors.ts'
import { base } from './page-routes.ts'

const secretHeader = Schema.Struct({
  host: text(300),
  name: text(100),
  value: Schema.NullOr(text(4_000)),
})
const scripts = Schema.Struct({
  scripts: list(Schema.Struct({ code: text(20_000), input: Schema.Json }), 200),
})

export const workflowRoutes = [
  on(
    'GET',
    '/api/bases/:id/runs',
    Effect.fnUntraced(function* (ask) {
      return json({ runs: yield* (yield* Automation).runs(yield* Person, base(ask)) })
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/press',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* body(Schema.Struct({ workflow: Schema.String, records: list(Schema.String, 1_000) }))
      return json(yield* (yield* Automation).press(yield* Person, base(ask), asked.workflow, asked.records))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/webhooks',
    Effect.fnUntraced(function* (ask) {
      const { workflow } = yield* body(Schema.Struct({ workflow: Schema.String })),
        { origin } = yield* Site
      return json(yield* (yield* Automation).makeWebhook(yield* Person, base(ask), workflow, origin))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/secrets',
    Effect.fnUntraced(function* (ask) {
      return json(yield* (yield* Automation).secrets(yield* Person, base(ask)))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/secrets',
    Effect.fnUntraced(function* (ask) {
      const { host, name, value } = yield* body(secretHeader)
      return yield* done((yield* Automation).setSecret(yield* Person, base(ask), host, name, value))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/connections',
    Effect.fnUntraced(function* (ask) {
      const given = yield* exactBody(connectionInput)
      return yield* done((yield* Automation).setConnection(yield* Person, base(ask), given))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/connections/remove',
    Effect.fnUntraced(function* (ask) {
      const { name } = yield* body(Schema.Struct({ name: Schema.String }))
      return yield* done((yield* Automation).removeConnection(yield* Person, base(ask), name))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/scripts',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* body(scripts)
      return json(yield* (yield* Automation).runScripts(yield* Person, base(ask), asked.scripts))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/change-hooks',
    Effect.fnUntraced(function* (ask) {
      return json(yield* (yield* Automation).changeHooks(yield* Person, base(ask)))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/change-hooks/remove',
    Effect.fnUntraced(function* (ask) {
      const { hook } = yield* body(Schema.Struct({ hook: Schema.String }))
      return yield* done((yield* Automation).removeChangeHook(yield* Person, base(ask), hook))
    }),
  ),
]
export const shareRoutes = [
  on(
    'GET',
    '/api/bases/:id/form-passwords',
    Effect.fnUntraced(function* (ask) {
      return json({ forms: yield* (yield* Forms).passwords(yield* Person, base(ask)) })
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/form-passwords',
    Effect.fnUntraced(function* (ask) {
      const { form, password } = yield* body(Schema.Struct({ form: Schema.String, password: formPassword }))
      return json(yield* (yield* Forms).setPassword(yield* Person, base(ask), form, password))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/links',
    Effect.fnUntraced(function* (ask) {
      return json(yield* (yield* ViewLinks).list(yield* Person, base(ask)))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/links',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* exactBody(Schema.Struct({ table: Schema.String, view: Schema.String, ...linkSettings }))
      return json(yield* (yield* ViewLinks).add(yield* Person, base(ask), asked))
    }),
  ),
  on(
    'PATCH',
    '/api/bases/:id/links/:link',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* exactBody(Schema.Struct({ ...linkSettings, newAddress: Schema.optional(Schema.Boolean) }))
      return json(yield* (yield* ViewLinks).change(yield* Person, base(ask), part(ask, 'link'), asked))
    }),
  ),
  on(
    'DELETE',
    '/api/bases/:id/links/:link',
    Effect.fnUntraced(function* (ask) {
      return yield* done((yield* ViewLinks).remove(yield* Person, base(ask), part(ask, 'link')))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/syncs',
    Effect.fnUntraced(function* (ask) {
      return json(yield* (yield* Syncs).list(yield* Person, base(ask)))
    }),
  ),
  on(
    'GET',
    '/api/bases/:id/syncs/from',
    Effect.fnUntraced(function* (ask) {
      return json(yield* (yield* Syncs).choices(yield* Person, base(ask), ask.query.base))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/syncs',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* exactBody(Schema.Struct(syncAsked))
      return json(yield* (yield* Syncs).add(yield* Person, base(ask), asked))
    }),
  ),
  on(
    'PATCH',
    '/api/bases/:id/syncs/:table',
    Effect.fnUntraced(function* (ask) {
      const asked = yield* exactBody(Schema.Struct(syncChanged))
      return json(yield* (yield* Syncs).change(yield* Person, base(ask), part(ask, 'table'), asked))
    }),
  ),
  on(
    'POST',
    '/api/bases/:id/syncs/:table/update',
    Effect.fnUntraced(function* (ask) {
      return json(yield* (yield* Syncs).updateNow(yield* Person, base(ask), part(ask, 'table')))
    }),
  ),
]
