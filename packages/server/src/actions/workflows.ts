/** Workflows, what they reach, and programs that hear of changes. */
import { find, isRefusal } from '@agent-tables/engine'
import { list, text, withDefault } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { type Answer, action } from '../action.ts'
import { hookInput } from '../change-hooks.ts'
import { connectionInput } from '../connections.ts'
import type { Parts } from '../http.ts'
import type { Actor } from '../people.ts'
import { base } from './inputs.ts'

const workflow = Schema.String.annotate({ description: 'The ID or name of a workflow' })
async function connectionsOf(automation: Parts['automation'], actor: Actor, base: string): Promise<Answer> {
  const kept = await automation.secrets(actor, base)
  return isRefusal(kept) ? kept : { connections: kept.connections }
}

export const workflowActions = [
  action(
    {
      name: 'try_workflow',
      says: 'What a workflow would do, step by step, for one record or with some JSON. Nothing is saved or sent, but its scripts do run and show what they give. It can be off.',
      reads: true,
      method: 'POST',
      path: '/bases/:base/workflows/try',
    },
    {
      base,
      workflow,
      record: Schema.optional(Schema.String).annotate({
        description: 'The ID of a record, r_..., unless it runs on a schedule or webhook',
      }),
      data: Schema.optional(Schema.Json).annotate({ description: 'What a webhook would bring' }),
    },
    ({ automation }, actor, { base, workflow, record, data }) => automation.tryOut(actor, base, workflow, record, data),
  ),
  action(
    {
      name: 'run_workflow',
      says: 'Run a workflow with "when": "pressed" on some records, as a person does with a button. One that has nothing to do with a record runs once without any. The reply says what each step did.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/run',
    },
    {
      base,
      workflow,
      records: list(Schema.String, 1_000).pipe(withDefault([])).annotate({ description: 'IDs of records, r_...' }),
    },
    ({ automation }, actor, { base, workflow, records }) => automation.press(actor, base, workflow, records),
  ),
  action(
    {
      name: 'workflow_runs',
      says: 'What workflows did lately, newest first: each step, how long it took in milliseconds, what went wrong and what still waits to be sent.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/workflows/runs',
    },
    { base, workflow: Schema.optional(workflow) },
    async ({ bases, automation }, actor, { base, workflow }) => {
      const now = await bases.open(actor, base),
        runs = await automation.runs(actor, base)
      if (isRefusal(now)) return now
      if (isRefusal(runs)) return runs
      const one = workflow === undefined ? undefined : find('workflow', now.base.workflows, workflow)
      if (isRefusal(one)) return one
      return { runs: runs.filter((run) => one === undefined || run.workflow === one.id) }
    },
  ),
  action(
    {
      name: 'make_webhook',
      says: 'A new address that sets off a workflow with "when": "webhook". Other programs POST JSON to it. It holds a secret and is shown this once; the one before stops working.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/webhook',
    },
    { base, workflow },
    ({ automation, origin }, actor, { base, workflow }) => automation.makeWebhook(actor, base, workflow, origin),
  ),
  action(
    {
      name: 'set_secret_header',
      says: 'Keep a header with a key or password, such as Authorization, for everything the workflows of this base send to one host. Nobody can read it again.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/secrets',
    },
    {
      base,
      host: text(300).annotate({ description: 'With its port if the address has one, such as hooks.example.com' }),
      name: text(100).annotate({ description: 'The name of the header' }),
      value: Schema.NullOr(text(4_000)).annotate({ description: 'Null takes it away' }),
    },
    async ({ automation }, actor, { base, host, name, value }) => {
      const no = await automation.setSecret(actor, base, host, name, value)
      return no ?? (await automation.secrets(actor, base))
    },
  ),
  action(
    {
      name: 'list_connections',
      says: 'What the steps "app", "email" and "send" of workflows can reach here: the services with their fields and what a connection to each needs, the connections of this base, the hosts this server sends to, and whether it can send email.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/workflows/connections',
    },
    { base },
    ({ automation }, actor, { base }) => automation.reach(actor, base),
  ),
  action(
    {
      name: 'set_connection',
      says: 'Keep a connection to Slack, Teams, Discord, Google Chat, Jira, GitHub, Linear or Notion under a name, for the workflow step "app". It replaces one of the same name. Nobody can read its address or token again. list_connections says what each needs.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/connections',
    },
    { base, ...connectionInput.fields },
    async ({ automation }, actor, { base, ...given }) =>
      (await automation.setConnection(actor, base, given)) ?? (await connectionsOf(automation, actor, base)),
  ),
  action(
    {
      name: 'remove_connection',
      says: 'Take a connection away. Steps that use it send nothing until there is one of this name again.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/workflows/connections/remove',
    },
    { base, name: Schema.String.annotate({ description: 'From list_connections' }) },
    async ({ automation }, actor, { base, name }) =>
      (await automation.removeConnection(actor, base, name)) ?? (await connectionsOf(automation, actor, base)),
  ),
  action(
    {
      name: 'add_change_webhook',
      says: 'Have every change of a base sent to an address, as it happens and in order: which records were added, changed or deleted, which fields changed with their new values, and new comments. The host has to be allowed by this server. The reply has a secret, shown this once. Each report is signed with it as standardwebhooks.com says: webhook-signature is "v1," and the base64 of the HMAC with SHA-256 of "{webhook-id}.{webhook-timestamp}.{body}", and the key is the base64 after "whsec_".',
      reads: false,
      method: 'POST',
      path: '/bases/:base/change-webhooks',
    },
    { base, ...hookInput },
    ({ automation }, actor, { base, ...asked }) => automation.addChangeHook(actor, base, asked),
  ),
  action(
    {
      name: 'list_change_webhooks',
      says: 'Who hears about changes of a base, how many reports still wait, what went wrong, and why one stopped. One that stopped has to be removed and added again.',
      reads: true,
      method: 'GET',
      path: '/bases/:base/change-webhooks',
    },
    { base },
    ({ automation }, actor, { base }) => automation.changeHooks(actor, base),
  ),
  action(
    {
      name: 'remove_change_webhook',
      says: 'Stop sending changes to an address. Reports that still wait are dropped.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/change-webhooks/remove',
    },
    { base, hook: Schema.String.annotate({ description: 'From list_change_webhooks, l_...' }) },
    async ({ automation }, actor, { base, hook }) => (await automation.removeChangeHook(actor, base, hook)) ?? {},
  ),
] as const
