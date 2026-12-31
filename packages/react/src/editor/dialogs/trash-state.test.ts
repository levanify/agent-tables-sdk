import { expect, test } from 'vitest'
import { type Message, type Model, start, update } from './trash-state.ts'

const from = [
  { item: '1', name: 'Sencha' },
  { item: '2', name: '' },
  { item: '3', name: 'Matcha' },
]
const after = (...messages: readonly Message[]): Model =>
  messages.reduce((model, message) => update(model, message)[0], start)
const choose = (item: string, on = true): Message => ({ is: 'choose', item, on })

test('brings back what is chosen and still in the trash', () => {
  const model = after(choose('1'), choose('3'), choose('gone'), choose('1', false), choose('1'))
  expect(update(model, { is: 'bring back', from })).toEqual([
    { ...model, isBusy: true },
    [{ do: 'bring back', items: ['1', '3'], says: 'Brought back 2 things.' }],
  ])
})
test('one thing is called by its name, and a record without one is a record', () => {
  const says = (item: string) => update(after(choose(item)), { is: 'bring back', from })[1][0]?.says
  expect([says('1'), says('2')]).toEqual(['Brought back Sencha.', 'Brought back a record.'])
})
test('nothing happens without a choice or a second time', () => {
  expect(update(start, { is: 'bring back', from })).toEqual([start, []])
  const busy = after(choose('1'), { is: 'bring back', from })
  expect(update(busy, { is: 'bring back', from })).toEqual([busy, []])
})
test('says what came back and what is missing, and is free once the trash was read again', () => {
  const back: Message = { is: 'brought back', says: 'Brought back Sencha.', missing: ['The link to Uji'] },
    model = after(choose('1'), { is: 'bring back', from }, back)
  expect(model).toMatchObject({
    chosen: [],
    isBusy: true,
    told: ['Brought back Sencha. This is missing:', 'The link to Uji'],
  })
  expect(update(model, { is: 'read again' })[0].isBusy).toBe(false)
  expect(update(model, { ...back, missing: [] })[0].told).toEqual(['Brought back Sencha.'])
})
test('after a problem the choice stays for another try, and the problem goes with it', () => {
  const failed = after(choose('1'), { is: 'bring back', from }, { is: 'not brought back', problem: 'No connection' })
  expect(failed).toMatchObject({ chosen: ['1'], isBusy: false, problem: 'No connection' })
  expect(update(failed, { is: 'bring back', from })[0]).toMatchObject({ isBusy: true, problem: undefined })
})
