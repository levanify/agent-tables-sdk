import { aiOf, emptyBase, isRefusal, type RawEdit, type Row, type Table } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { aiCellNow, aiNow, limitSays } from '../ai-host.ts'
import { MemoryBase } from '../memory-base.ts'
import { aiStarts } from './dialogs/ai-parts.tsx'
import { draftOf, partsOf } from './dialogs/field-parts.tsx'

function start(when: 'hand' | 'changed' = 'changed') {
  const host = new MemoryBase({ base: emptyBase, me: { id: 'u_ann', name: 'Ann' } })
  const edit = (...edits: readonly RawEdit[]) => {
    const no = host.edit(edits)
    if (isRefusal(no)) throw new Error(no.message)
  }
  edit(
    {
      edit: 'addTable',
      id: 't_main',
      name: 'Main',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_notes', name: 'Notes', kind: 'long' },
        { id: 'f_sum', name: 'Summary', kind: 'text', ai: { prompt: 'Sum up {Notes} for {Name}', when } },
      ],
    },
    { edit: 'addRecords', table: 't_main', records: [{ id: 'r_1', values: { Name: 'Ada' } }] },
  )
  const table = () => host.view().base.tables['t_main'] as Table
  return { host, edit, table, row: () => table().records['r_1'] as Row, sum: () => table().fields['f_sum'] ?? never() }
}
const never = (): never => {
  throw new Error('Not there')
}
const state = (parts: object = {}) => aiNow.parse({ isOn: true, usedToday: 3, mostADay: 1_000, fields: [], ...parts })
const queue = (parts: object) => [{ table: 't_main', field: 'f_sum', waiting: [], problems: [], ...parts }]

test('the dialog shows the prompt with names, and saves it unchanged after a field was renamed', () => {
  const { host, edit, table, sum } = start()
  edit({ edit: 'changeField', table: 't_main', field: 'f_notes', name: 'Remarks' })
  const draft = draftOf(host.view().base, table(), sum())
  expect(draft.ai).toEqual({ prompt: 'Sum up {Remarks} for {Name}', when: 'changed' })
  edit({ edit: 'changeField', table: 't_main', field: 'f_sum', name: 'Short', ...partsOf('text', draft, [], false) })
  expect(aiOf(sum())).toEqual({ prompt: 'Sum up {f_notes} for {f_name}', when: 'changed' })
  const off = partsOf('text', { ...draft, ai: undefined }, [], false)
  edit({ edit: 'changeField', table: 't_main', field: 'f_sum', ...off })
  expect(aiOf(sum())).toBeUndefined()
  // Another kind takes no AI, and the dialog does not send it.
  expect(partsOf('email', draft, [], false)).not.toHaveProperty('ai')
})
test('the ready starts fit the kind, read the long text, and are taken as they are', () => {
  const { edit, table, sum } = start()
  expect(aiStarts(table(), 'text', sum()).map(({ says }) => says)).toEqual([
    'Summarize',
    'Pull out a value',
    'Translate',
    'Write a draft',
  ])
  expect(aiStarts(table(), 'email', undefined)).toEqual([])
  // A field does not read itself.
  expect(aiStarts(table(), 'long', table().fields['f_notes'])[0]?.prompt).toContain('{Name}')
  for (const kind of ['text', 'long', 'choice', 'choices', 'number', 'date', 'checkbox'] as const)
    for (const { says, prompt } of aiStarts(table(), kind, undefined)) {
      expect(prompt).toContain('{Notes}')
      edit({
        edit: 'addField',
        table: 't_main',
        field: { name: `${kind} ${says}`, kind, ai: { prompt, when: 'hand' } },
      })
    }
})
test('a cell says whether AI wrote it, and what happens when its fields change', () => {
  const { edit, table, row, sum } = start()
  expect(aiCellNow(state(), table(), row(), sum()).says).toBe('AI writes this when Notes or Name changes.')
  edit({ edit: 'setValues', table: 't_main', records: [{ id: 'r_1', values: { Summary: 'Mine' } }] })
  expect(aiCellNow(state(), table(), row(), sum())).toEqual({
    is: 'idle',
    says: 'AI did not write this, so it stays when Notes or Name changes. Running AI replaces it.',
  })
})
test('a cell shows what waits, why it waits longer, and what went wrong', () => {
  const { table, row, sum } = start('hand'),
    now = (parts: object, rest: object = {}) =>
      aiCellNow(state({ fields: queue(parts), ...rest }), table(), row(), sum())
  expect(now({ waiting: ['r_1'] })).toEqual({ is: 'waiting', says: 'Waiting for AI.' })
  expect(now({ waiting: ['r_1'], trouble: 'The AI service has trouble' }).says).toBe(
    'Waiting for AI. The AI service has trouble, so it is tried again by itself.',
  )
  expect(now({ waiting: ['r_1'] }, { usedToday: 1_000 }).says).toContain('1,000 times in this base today, and that is')
  expect(now({ problems: [{ record: 'r_1', says: 'AI declined to answer this' }] })).toEqual({
    is: 'problem',
    says: 'AI declined to answer this.',
  })
  expect(now({ waiting: ['r_2'] }).is).toBe('idle')
  expect(now({}, { isOn: false }).says).toContain('no key')
  expect(limitSays(state())).toBe('AI has been asked 3 times in this base today. The limit is 1,000 a day.')
})
