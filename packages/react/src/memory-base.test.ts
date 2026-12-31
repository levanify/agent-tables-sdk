import { emptyBase } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { MemoryBase } from './memory-base.ts'

const start = () => {
  const kept: number[] = [],
    host = new MemoryBase({
      base: emptyBase,
      changed: ({ tables }) => {
        kept.push(Object.keys(tables).length)
        if (fails) throw new Error('The disk is full')
      },
    })
  let fails = false
  host.edit([{ edit: 'addTable', id: 't_1', name: 'Jobs', fields: [{ id: 'f_1', name: 'Name', kind: 'text' }] }])
  host.edit([{ edit: 'addRecords', table: 'Jobs', records: [{ id: 'r_1', values: { Name: 'Roof' } }] }])
  const step = { id: 's_1', kind: 'set', values: { Name: 'Done' } }
  host.edit([{ edit: 'addWorkflow', id: 'w_1', name: 'Finish', table: 'Jobs', when: 'pressed', steps: [step] }])
  host.edit([{ edit: 'changeWorkflow', workflow: 'Finish', on: true }])
  return {
    host,
    kept,
    fail: (does: boolean) => {
      fails = does
    },
  }
}
test('what goes wrong while a workflow runs by hand rejects, and is not thrown at once', async () => {
  const { host, fail } = start()
  fail(true)
  const pressed = host.press('w_1', ['r_1'])
  await expect(pressed).rejects.toThrow('The disk is full')
  await expect(host.press('w_9', [])).rejects.toThrow('This workflow is gone')
  fail(false)
  await host.press('w_1', ['r_1'])
})
test('the page can keep the base, also after a listener that throws', () => {
  const { host, kept } = start(),
    before = kept.length
  host.subscribe(() => {
    throw new Error('A listener failed')
  })
  const rename = () => host.edit([{ edit: 'changeTable', table: 'Jobs', name: 'Work' }])
  expect(rename).toThrow('A listener failed')
  expect(kept).toHaveLength(before + 1)
})
