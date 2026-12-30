import { fileURLToPath } from 'node:url'
import { checkContract } from '@agent-kit/product/check'
import { expect, test } from 'vitest'
import { z } from 'zod'
import { actions } from './actions.ts'
import type { Parts } from './http.ts'
import type { Agent } from './people.ts'
import { stockroom } from './stock.ts'

const offered = actions.filter(({ kit }) => kit !== undefined)

const listEdits = (input: object) => {
  const list = actions.find(({ name }) => name === 'list_edits')
  if (list === undefined) throw new Error('No list_edits')
  return list.run({} as Parts, { mayEdit: true } as Agent, input)
}

test('what Agent Kit offers sends nobody to a tool that it leaves out', async () => {
  const { edits } = z.object({ edits: z.array(z.object({ edit: z.string() })) }).parse(await listEdits({}))
  const texts = [
    ...offered.map(
      ({ says, input }) => says + JSON.stringify(z.toJSONSchema(input, { unrepresentable: 'any', io: 'input' })),
    ),
    ...(await Promise.all(edits.map(async ({ edit }) => JSON.stringify(await listEdits({ names: [edit] }))))),
  ]
  const missing = actions.filter(
    ({ name, kit }) => kit === undefined && texts.some((text) => new RegExp(`\\b${name}\\b`).test(text)),
  )
  expect(missing.map(({ name }) => name).toSorted()).toEqual([
    // For comments with files, AI fields and workflows, which are set up in Agent Tables itself.
    'add_comment_file',
    'list_connections',
    'record_comments',
    'run_ai_field',
    'set_secret_header',
  ])
})

test('Agent Kit can put a file in a record and look up what a formula can do', () => {
  expect(offered.map(({ name }) => name)).toEqual(expect.arrayContaining(['add_file', 'read_file', 'list_functions']))
})

test('an unknown name does not hide the edits that are known', async () => {
  expect(await listEdits({ names: ['updateRecords', 'setValues'] })).toMatchObject({
    edits: [{ edit: 'setValues' }],
    unknown: ['updateRecords'],
  })
  expect(await listEdits({ names: ['updateRecords'] })).toMatchObject({ refused: 'not_there' })
})

test('Agent Kit can work with every tool, and a released one stays as it is or gets a higher actionVersion', async () => {
  const room = await stockroom(),
    { rpc, agent, close } = await room.copy()
  const { tools } = await rpc(agent, 'tools/list'),
    { resources } = await rpc(agent, 'resources/list')
  await close()
  room.end()
  checkContract(fileURLToPath(new URL('kit-contract.json', import.meta.url)), { tools, resources })
  const listed = z
    .array(
      z.object({
        name: z.string(),
        inputSchema: z.object({
          properties: z.record(z.string(), z.unknown()),
          required: z.array(z.string()).default([]),
        }),
        _meta: z
          .object({ kit: z.unknown(), ui: z.object({ resourceUri: z.string() }).optional() })
          .partial()
          .default({}),
      }),
    )
    .parse(tools)
  expect(listed.map(({ name }) => name)).toEqual(actions.map(({ name }) => name))
  expect(listed.filter(({ _meta }) => _meta.ui !== undefined)).toMatchObject([
    { name: 'read_base', _meta: { ui: { resourceUri: resources[0].uri } } },
  ])
  // Agent Kit does without these on purpose, but other agents have them. A new action has to be here, or has a contract.
  const written = listed
    .filter(({ _meta }) => _meta.kit === undefined)
    .map(({ name, inputSchema: { properties, required } }) => {
      const fields = Object.keys(properties).map((field) => (required.includes(field) ? field : `${field}?`))
      return `${name}(${fields.join(', ')})`
    })
  expect(written).toMatchInlineSnapshot(`
    [
      "rename_base(base, title)",
      "duplicate_base(base, title)",
      "export_base(base)",
      "import_base(file, title?)",
      "restore_version(base, revision, changeId?)",
      "read_trash(base, after?, limit?)",
      "bring_back(base, items, changeId?)",
      "preview_replace(base, table, view?, filter?, search?, fields?, find, replace, matchCase?, whole?, after?, limit?)",
      "replace_text(base, table, view?, filter?, search?, fields?, find, replace, matchCase?, whole?, revision, changeId?)",
      "import_excel(base, excel, sheet?, changeId?)",
      "import_records(base, table, csv?, excel?, sheet?, columns?, match?, preview?, changeId?)",
      "export_excel(base, table?, view?)",
      "record_comments(base, table, record)",
      "add_comment_file(base, table, record, comment?, text?, replyTo?, name, content, changeId?)",
      "try_workflow(base, workflow, record?, data?)",
      "run_workflow(base, workflow, records?)",
      "workflow_runs(base, workflow?)",
      "make_webhook(base, workflow)",
      "set_secret_header(base, host, name, value)",
      "list_connections(base)",
      "set_connection(base, name, app, address?, account?, token?)",
      "remove_connection(base, name)",
      "add_change_webhook(base, address, table?, kinds?)",
      "list_change_webhooks(base)",
      "remove_change_webhook(base, hook)",
      "run_ai_field(base, table, view?, filter?, search?, field, records?, all?)",
      "ai_waiting(base)",
      "cancel_ai(base, table, field, records?)",
      "read_notifications(unread?, after?, limit?)",
      "mark_notifications_read(ids?, all?)",
      "notification_settings()",
      "set_notification_settings(off?, email?)",
      "watch_record(base, table, record, on?)",
      "list_view_links(base)",
      "share_view(base, table, view, password?, ends?, csv?)",
      "change_view_link(base, link, password?, ends?, csv?, newAddress?)",
      "remove_view_link(base, link)",
      "list_synced_tables(base)",
      "add_synced_table(base, name, view?, csv?, keeps?)",
      "change_synced_table(base, table, view?, csv?, keeps?)",
      "update_synced_table(base, table)",
      "set_form_password(base, form, password)",
    ]
  `)
})
