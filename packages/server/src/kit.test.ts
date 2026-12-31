import { fileURLToPath } from 'node:url'
import { checkContract } from '@agent-kit/product/check'
import { inputJsonSchema, stored, withDefault } from '@agent-tables/engine/schema'
import { Context, Effect, Schema } from 'effect'
import { expect, test } from 'vitest'
import { Agent } from './actions/action.ts'
import { actions } from './actions/index.ts'
import { stockroom } from './stock.ts'

const offered = actions.filter(({ kit }) => kit !== false)

const listEdits = (input: object) => {
  const list = actions.find(({ name }) => name === 'list_edits')
  if (list === undefined) throw new Error('No list_edits')
  type Run = ReturnType<typeof list.run>
  // It needs no more than who asks, though all actions together need more.
  const agent = Context.make(Agent, { mayEdit: true } as Agent['Service']) as Context.Context<Effect.Services<Run>>,
    run: Effect.Effect<Effect.Success<Run>, Effect.Error<Run>, Effect.Services<Run>> = list.run(input)
  const said = Effect.match(run, {
    onSuccess: ({ data }) => data,
    onFailure: (error) => ('code' in error ? { refused: error.code } : error),
  })
  return Effect.runPromise(Effect.provideContext(said, agent))
}

test('what Agent Kit offers sends nobody to a tool that it leaves out', async () => {
  const { edits } = stored(Schema.Struct({ edits: Schema.Array(Schema.Struct({ edit: Schema.String })) }))(
    await listEdits({}),
  )
  const texts = [
    ...offered.map(({ description, input }) => description + JSON.stringify(inputJsonSchema(input))),
    ...(await Promise.all(edits.map(async ({ edit }) => JSON.stringify(await listEdits({ names: [edit] }))))),
  ]
  const missing = actions.filter(
    ({ name, kit }) => kit === false && texts.some((text) => new RegExp(`\\b${name}\\b`).test(text)),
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
  checkContract(fileURLToPath(new URL('kit-contract.json', import.meta.url)), { tools, resources })
  const listed = stored(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        inputSchema: Schema.Struct({
          properties: Schema.Record(Schema.String, Schema.Unknown),
          required: Schema.Array(Schema.String).pipe(withDefault([])),
        }),
        _meta: Schema.Struct({
          kit: Schema.optional(Schema.Unknown),
          ui: Schema.optional(Schema.Struct({ resourceUri: Schema.String })),
        }).pipe(withDefault({})),
      }),
    ),
  )(tools)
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
