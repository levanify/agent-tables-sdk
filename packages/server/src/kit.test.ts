import { expect, test } from 'vitest'
import { z } from 'zod'
import { actions } from './actions.ts'
import type { Parts } from './http.ts'
import type { Actor } from './people.ts'

const offered = actions.filter(({ kit }) => kit !== undefined)

const listEdits = (input: object) => {
  const list = actions.find(({ name }) => name === 'list_edits')
  if (list === undefined) throw new Error('No list_edits')
  return list.run({} as Parts, { mayEdit: true } as Actor, input)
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
