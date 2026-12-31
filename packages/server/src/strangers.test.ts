import type { RawEdit } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { type Server, setUp } from './share-setup.testing.ts'

const table = 'People'
/** People has a view with a public link that shows Ada and not Bob, and an open form with a password. */
async function open() {
  const server = await setUp()
  const { sales, edit, ok } = server
  await edit(
    sales,
    { edit: 'addTable', id: 't_teams', name: 'Teams', fields: [{ id: 'f_team', name: 'Name', kind: 'text' }] },
    { edit: 'addRecords', table: 'Teams', records: [{ values: { Name: 'Red' } }, { values: { Name: 'Blue' } }] },
    ...[
      {
        id: 'f_link',
        name: 'Team',
        kind: 'link',
        table: 'Teams',
        filter: { rules: [{ field: 'Name', test: 'is', value: 'Red' }] },
      },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['New', 'Fired'] },
      { id: 'f_mail', name: 'Mail', kind: 'text' },
      { id: 'f_double', name: 'Double', kind: 'formula', formula: '{Deal} * 2' },
      { id: 'f_same', name: 'Same', kind: 'formula', formula: '{Double}' },
    ].map((field) => ({ edit: 'addField', table, field })),
    { edit: 'changeView', table, view: 'Big deals', hidden: ['Secret', 'Scan', 'Double', 'Team', 'Stage', 'Mail'] },
    { edit: 'addView', id: 'v_all', table, name: 'All of it', kind: 'grid' },
    {
      edit: 'addForm',
      id: 'm_ask',
      table,
      name: 'Apply',
      open: true,
      closes: '2026-02-01T00:00:00Z',
      questions: [{ field: 'Name' }, { field: 'Team', names: true }, { field: 'Stage', options: ['New'] }],
    },
    { edit: 'addForm', id: 'm_shut', table, name: 'Shut', open: false, questions: [{ field: 'Name' }] },
  )
  await ok('POST', `/api/bases/${sales}/form-passwords`, { form: 'm_ask', password: 'a long password' })
  await ok('POST', `/api/bases/${sales}/links`, { table, view: 'Big deals' })
  return server
}
/** What an agent is told that may write and not publish. */
async function tried(server: Server, edits: readonly RawEdit[]) {
  const agent = await server.agent('ann', true, false),
    { revision } = await server.read(server.sales)
  return agent('POST', `/bases/${server.sales}/edits`, { revision, says: 'Try it', edits })
}
const refusal = {
  status: 403,
  body: { message: expect.stringContaining('may not open anything to people without an account') },
}
const view = (change: object): RawEdit => ({ edit: 'changeView', table, view: 'Big deals', ...change })
const form = (change: object): RawEdit => ({ edit: 'changeForm', form: 'Apply', ...change })
const shown = ['Secret', 'Scan', 'Double', 'Team', 'Stage', 'Mail']

test.each<[string, ...RawEdit[]]>([
  ['shows a hidden column of a view with a link', view({ hidden: shown.slice(1) })],
  ['takes its filter away', view({ filter: null })],
  ['widens its filter', view({ filter: { rules: [{ field: 'Deal', test: 'more', value: 0 }] } })],
  ['colours it by a hidden column', view({ colorBy: { field: 'Stage' } })],
  ['adds a column to it', { edit: 'addField', table, field: { name: 'Wage', kind: 'formula', formula: '{Secret}' } }],
  ['lets a column of it work out something else', { edit: 'changeField', table, field: 'Same', formula: '{Secret}' }],
  [
    'lets a column behind that work out something else',
    { edit: 'changeField', table, field: 'Double', formula: '{Secret}' },
  ],
  ['deletes the field that its filter is about', { edit: 'deleteField', table, field: 'Deal' }],
  ['asks more in an open form', form({ questions: [{ field: 'Name' }, { field: 'Mail' }] })],
  ['offers more options there', form({ questions: [{ field: 'Stage' }] })],
  ['offers more records there', { edit: 'changeField', table, field: 'Team', filter: null }],
  ['keeps it open for longer', form({ closes: null })],
  ['opens a form', { edit: 'changeForm', form: 'Shut', open: true }],
])('an agent that may not publish is refused when it %s', async (_what, ...edits) => {
  const server = await open()
  expect(await tried(server, edits)).toMatchObject(refusal)
  // A person can do it.
  await server.edit(server.sales, ...edits)
})
test.each<[string, ...RawEdit[]]>([
  ['adds a record', { edit: 'addRecords', table, records: [{ values: { Name: 'Cy', Deal: 9 } }] }],
  [
    'changes a value that lets a record pass',
    { edit: 'setValues', table, records: [{ id: 'r_bob', values: { Deal: 9 } }] },
  ],
  ['hides a column', view({ hidden: [...shown, 'Photo'] })],
  [
    'adds a rule to a filter',
    view({
      filter: {
        rules: [
          { field: 'Deal', test: 'more', value: 2 },
          { field: 'Name', test: 'filled' },
        ],
      },
    }),
  ],
  [
    'adds a column that stays hidden',
    { edit: 'addField', table, field: { id: 'f_wage', name: 'Wage', kind: 'number' } },
    view({ hidden: [...shown, 'Wage'] }),
  ],
  ['changes a view without a link', { edit: 'changeView', table, view: 'All of it', filter: null, hidden: ['Name'] }],
  [
    'renames and sorts',
    { edit: 'changeField', table, field: 'Double', name: 'Twice' },
    view({ sorts: [{ field: 'Name' }] }),
  ],
  ['closes a form', form({ open: false })],
  ['asks less', form({ questions: [{ field: 'Name' }] })],
  ['asks more in a form that is closed', { edit: 'changeForm', form: 'Shut', questions: [{ field: 'Mail' }] }],
])('an agent that may not publish still %s', async (_what, ...edits) => {
  const server = await open()
  expect(await tried(server, edits)).toMatchObject({ status: 200 })
})
test('undo does not show more either', async () => {
  const server = await open(),
    agent = await server.agent('ann', true, false)
  const change = await server.edit(server.sales, view({ hidden: [...shown, 'Photo'] }))
  expect(await agent('POST', `/bases/${server.sales}/undo`, { change })).toMatchObject(refusal)
})
test('an agent that may not publish can set a password, and not take one away or replace it', async () => {
  const server = await open(),
    limited = await server.agent('ann', true, false),
    full = await server.agent()
  const set = (agent: typeof limited, name: string, password: string | null) =>
    agent('POST', `/bases/${server.sales}/forms/password`, { form: name, password })
  expect(await set(limited, 'Apply', null)).toMatchObject(refusal)
  expect(await set(limited, 'Apply', 'known to it')).toMatchObject(refusal)
  expect(await set(limited, 'Shut', 'known to it')).toMatchObject({ status: 200 })
  expect(await set(full, 'Apply', null)).toMatchObject({ status: 200, body: { hasPassword: false } })
})
