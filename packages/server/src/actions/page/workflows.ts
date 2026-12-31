/** Workflows, and what they reach. */
import { list, text } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { connectionInput } from '../../rules/work.ts'
import { Automation } from '../../services/automation.ts'
import { Site } from '../site.ts'
import { forPerson } from './asking.ts'

export const workflowAsks = [
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/runs',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      return { runs: yield* (yield* Automation).runs(actor, id) }
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/press',
    body: Schema.Struct({ workflow: Schema.String, records: list(Schema.String, 1_000) }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* Automation).press(actor, id, body.workflow, body.records)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/webhooks',
    body: Schema.Struct({ workflow: Schema.String }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* Automation).makeWebhook(actor, id, body.workflow, (yield* Site).origin)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/secrets',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      return yield* (yield* Automation).secrets(actor, id)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/secrets',
    body: Schema.Struct({ host: text(300), name: text(100), value: Schema.NullOr(text(4_000)) }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      yield* (yield* Automation).setSecret(actor, id, body.host, body.name, body.value)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/connections',
    body: connectionInput,
    isExact: true,
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      yield* (yield* Automation).setConnection(actor, id, body)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/connections/remove',
    body: Schema.Struct({ name: Schema.String }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      yield* (yield* Automation).removeConnection(actor, id, body.name)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/scripts',
    body: Schema.Struct({ scripts: list(Schema.Struct({ code: text(20_000), input: Schema.Json }), 200) }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* Automation).runScripts(actor, id, body.scripts)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/change-hooks',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      return yield* (yield* Automation).changeHooks(actor, id)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/change-hooks/remove',
    body: Schema.Struct({ hook: Schema.String }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      yield* (yield* Automation).removeChangeHook(actor, id, body.hook)
    }),
  }),
] as const
