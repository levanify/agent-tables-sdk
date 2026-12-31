import type { Workflow } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { MemoryBase } from '../../memory-base.ts'
import { type Message, type Model, readData, start, update, type What } from './try-state.ts'

const now = new MemoryBase().view()
const whatFor = (when: Workflow['when']): What => {
  const draft: Workflow = { ...{ id: 'w_1', name: 'Hear', table: 't_1', on: true, order: 0 }, when, steps: [] }
  return { now, draft, saving: undefined, record: undefined }
}
const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)

test('tries the workflow with the JSON as it is typed, and once at a time', () => {
  const what = whatFor('webhook'),
    ready = after({ is: 'type', data: '{"name":"Bo"}' }),
    [busy, commands] = update(ready, { is: 'try', what })
  expect(busy).toEqual({ ...ready, isBusy: true })
  expect(commands).toEqual([{ do: 'try', what, data: { name: 'Bo' } }])
  expect(update(busy, { is: 'try', what })).toEqual([busy, []])
})
test('waits for JSON that can be read, but only where some comes in', () => {
  const broken = after({ is: 'type', data: '{"name":' })
  expect(update(broken, { is: 'try', what: whatFor('webhook') })).toEqual([broken, []])
  expect(update(broken, { is: 'try', what: whatFor('added') })[1]).toMatchObject([{ do: 'try', data: undefined }])
  expect([readData('null'), readData('{')]).toEqual([{ data: null }, undefined])
})
test('what it showed goes with another record, and stays while the JSON changes', () => {
  const gave = { fits: true, steps: [] },
    model = after({ is: 'try', what: whatFor('added') }, { is: 'tried', gave })
  expect(model).toMatchObject({ isBusy: false, tried: gave })
  expect(update(model, { is: 'type', data: '1' })[0].tried).toBe(gave)
  expect(update(model, { is: 'pick record', record: 'r_1' })[0]).toMatchObject({ record: 'r_1', tried: undefined })
})
