/** Workflows, what they reach, and programs that hear of changes. */
import { find, reportKinds } from '@agent-tables/engine'
import { int, list, text, withDefault } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { hookInput } from '../change-hooks.ts'
import { connectionInput } from '../connections.ts'
import { orRefuse } from '../data/refusals.ts'
import { Automation } from '../moving.ts'
import type { Actor } from '../rules/people.ts'
import { Bases } from '../services/bases.ts'
import { act } from './action.ts'
import { base } from './inputs.ts'
import { optional, part } from './shapes.ts'
import { Site } from './site.ts'

const workflow = Schema.String.annotate({ description: 'The ID or name of a workflow' })
const connections = Schema.Array(
  Schema.Struct({ name: Schema.String, app: Schema.String, host: Schema.String, allowed: Schema.Boolean }),
)
const headers = Schema.Array(Schema.Struct({ host: Schema.String, name: Schema.String }))
const secrets = Schema.Struct({ webhooks: Schema.Array(Schema.Unknown), headers, connections })
const run = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  ...{ at: Schema.String, workflow: Schema.String, records: int, problem: Schema.NullOr(Schema.String) },
  /** In milliseconds, waiting for other servers included. */
  took: Schema.NullOr(Schema.Number),
  /** How many sends are still to go. */
  waiting: int,
  steps: Schema.Array(
    Schema.Struct({
      ...{ step: Schema.String, says: Schema.String, waiting: optional(int), sent: optional(int) },
      ...{ problem: optional(Schema.String), again: optional(Schema.String) },
    }),
  ),
})
const hook = Schema.Struct({
  ...{ hook: Schema.String, host: Schema.String, table: optional(Schema.String) },
  kinds: Schema.Array(Schema.Literals(reportKinds)),
  ...{ addedBy: Schema.String, created: Schema.String, waiting: int, problem: optional(Schema.String) },
  ...{ again: optional(Schema.String), stopped: optional(Schema.String) },
})
const app = Schema.Struct({
  ...{ app: Schema.String, title: Schema.String, does: Schema.String, how: Schema.String },
  connection: Schema.Struct({
    ...{ address: Schema.String, account: optional(Schema.String), token: optional(Schema.String) },
  }),
  fields: Schema.Record(Schema.String, Schema.String),
})

const connectionsOf = Effect.fnUntraced(function* (actor: Actor, base: string) {
  const { connections } = yield* (yield* Automation).secrets(actor, base)
  return { connections }
})

export const workflowActions = [
  act({
    name: 'try_workflow',
    description:
      'What a workflow would do, step by step, for one record or with some JSON. Nothing is saved or sent, but its scripts do run and show what they give. It can be off.',
    scope: 'read',
    method: 'POST',
    path: '/bases/:base/workflows/try',
    input: {
      base,
      workflow,
      record: Schema.optional(Schema.String).annotate({
        description: 'The ID of a record, r_..., unless it runs on a schedule or webhook',
      }),
      data: Schema.optional(Schema.Json).annotate({ description: 'What a webhook would bring' }),
    },
    answer: Schema.Struct({
      fits: Schema.Boolean,
      steps: Schema.Array(
        Schema.Struct({
          ...{ step: Schema.String, says: Schema.String },
          /** What it would add, change, send or give. Each kind of step shows something else. */
          shows: optional(Schema.Array(part)),
        }),
      ),
      problem: optional(Schema.String),
      wants: optional(Schema.Array(Schema.Unknown)),
    }),
    run: Effect.fnUntraced(function* ({ base, workflow, record, data }, actor) {
      return yield* (yield* Automation).tryOut(actor, base, workflow, record, data)
    }),
  }),
  act({
    name: 'run_workflow',
    description:
      'Run a workflow with "when": "pressed" on some records, as a person does with a button. One that has nothing to do with a record runs once without any. The reply says what each step did.',
    scope: 'write',
    path: '/bases/:base/workflows/run',
    input: {
      base,
      workflow,
      records: list(Schema.String, 1_000).pipe(withDefault([])).annotate({ description: 'IDs of records, r_...' }),
    },
    // Nothing, if as many others ran meanwhile as are kept.
    answer: Schema.Union([run, Schema.Struct({})]),
    run: Effect.fnUntraced(function* ({ base, workflow, records }, actor) {
      return yield* (yield* Automation).press(actor, base, workflow, records)
    }),
  }),
  act({
    name: 'workflow_runs',
    description:
      'What workflows did lately, newest first: each step, how long it took in milliseconds, what went wrong and what still waits to be sent.',
    scope: 'read',
    path: '/bases/:base/workflows/runs',
    input: { base, workflow: Schema.optional(workflow) },
    answer: Schema.Struct({ runs: Schema.Array(run) }),
    run: Effect.fnUntraced(function* ({ base, workflow }, actor) {
      const now = yield* (yield* Bases).open(actor, base),
        runs = yield* (yield* Automation).runs(actor, base),
        one = workflow === undefined ? undefined : yield* orRefuse(find('workflow', now.base.workflows, workflow))
      return { runs: runs.filter((run) => one === undefined || run.workflow === one.id) }
    }),
  }),
  act({
    name: 'make_webhook',
    description:
      'A new address that sets off a workflow with "when": "webhook". Other programs POST JSON to it. It holds a secret and is shown this once; the one before stops working.',
    scope: 'write',
    path: '/bases/:base/workflows/webhook',
    input: { base, workflow },
    answer: Schema.Struct({ address: Schema.String }),
    run: Effect.fnUntraced(function* ({ base, workflow }, actor) {
      const { origin } = yield* Site
      return yield* (yield* Automation).makeWebhook(actor, base, workflow, origin)
    }),
  }),
  act({
    name: 'set_secret_header',
    description:
      'Keep a header with a key or password, such as Authorization, for everything the workflows of this base send to one host. Nobody can read it again.',
    scope: 'write',
    path: '/bases/:base/workflows/secrets',
    input: {
      base,
      host: text(300).annotate({ description: 'With its port if the address has one, such as hooks.example.com' }),
      name: text(100).annotate({ description: 'The name of the header' }),
      value: Schema.NullOr(text(4_000)).annotate({ description: 'Null takes it away' }),
    },
    answer: secrets,
    run: Effect.fnUntraced(function* ({ base, host, name, value }, actor) {
      const automation = yield* Automation
      yield* automation.setSecret(actor, base, host, name, value)
      return yield* automation.secrets(actor, base)
    }),
  }),
  act({
    name: 'list_connections',
    description:
      'What the steps "app", "email" and "send" of workflows can reach here: the services with their fields and what a connection to each needs, the connections of this base, the hosts this server sends to, and whether it can send email.',
    scope: 'read',
    path: '/bases/:base/workflows/connections',
    input: { base },
    answer: Schema.Struct({
      ...{ connections, secretHeaders: headers, sendTo: Schema.Array(Schema.String), canEmail: Schema.Boolean },
      apps: Schema.Array(app),
    }),
    run: Effect.fnUntraced(function* ({ base }, actor) {
      return yield* (yield* Automation).reach(actor, base)
    }),
  }),
  act({
    name: 'set_connection',
    description:
      'Keep a connection to Slack, Teams, Discord, Google Chat, Jira, GitHub, Linear or Notion under a name, for the workflow step "app". It replaces one of the same name. Nobody can read its address or token again. list_connections says what each needs.',
    scope: 'write',
    path: '/bases/:base/workflows/connections',
    input: { base, ...connectionInput.fields },
    answer: Schema.Struct({ connections }),
    run: Effect.fnUntraced(function* ({ base, ...given }, actor) {
      yield* (yield* Automation).setConnection(actor, base, given)
      return yield* connectionsOf(actor, base)
    }),
  }),
  act({
    name: 'remove_connection',
    description: 'Take a connection away. Steps that use it send nothing until there is one of this name again.',
    scope: 'write',
    path: '/bases/:base/workflows/connections/remove',
    input: { base, name: Schema.String.annotate({ description: 'From list_connections' }) },
    answer: Schema.Struct({ connections }),
    run: Effect.fnUntraced(function* ({ base, name }, actor) {
      yield* (yield* Automation).removeConnection(actor, base, name)
      return yield* connectionsOf(actor, base)
    }),
  }),
  act({
    name: 'add_change_webhook',
    description:
      'Have every change of a base sent to an address, as it happens and in order: which records were added, changed or deleted, which fields changed with their new values, and new comments. The host has to be allowed by this server. The reply has a secret, shown this once. Each report is signed with it as standardwebhooks.com says: webhook-signature is "v1," and the base64 of the HMAC with SHA-256 of "{webhook-id}.{webhook-timestamp}.{body}", and the key is the base64 after "whsec_".',
    scope: 'write',
    path: '/bases/:base/change-webhooks',
    input: { base, ...hookInput },
    answer: Schema.Struct({ hook: Schema.String, secret: Schema.String }),
    run: Effect.fnUntraced(function* ({ base, ...asked }, actor) {
      return yield* (yield* Automation).addChangeHook(actor, base, asked)
    }),
  }),
  act({
    name: 'list_change_webhooks',
    description:
      'Who hears about changes of a base, how many reports still wait, what went wrong, and why one stopped. One that stopped has to be removed and added again.',
    scope: 'read',
    path: '/bases/:base/change-webhooks',
    input: { base },
    answer: Schema.Struct({ hooks: Schema.Array(hook) }),
    run: Effect.fnUntraced(function* ({ base }, actor) {
      return yield* (yield* Automation).changeHooks(actor, base)
    }),
  }),
  act({
    name: 'remove_change_webhook',
    description: 'Stop sending changes to an address. Reports that still wait are dropped.',
    scope: 'write',
    path: '/bases/:base/change-webhooks/remove',
    input: { base, hook: Schema.String.annotate({ description: 'From list_change_webhooks, l_...' }) },
    answer: Schema.Struct({}),
    run: Effect.fnUntraced(function* ({ base, hook }, actor) {
      yield* (yield* Automation).removeChangeHook(actor, base, hook)
      return {}
    }),
  }),
] as const
