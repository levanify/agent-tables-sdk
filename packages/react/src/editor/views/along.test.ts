import { expect, test } from 'vitest'
import { slipText } from './saved-plans.tsx'
import { alongText } from './use-time-drag.ts'

test('while a bar moves it says how many others move, and how many of them are not in the view', () => {
  const shown = new Set(['r_1', 'r_2', 'r_3'])
  expect(alongText(['r_1'], 'r_1', shown)).toBeUndefined()
  expect(alongText(['r_1', 'r_2'], 'r_1', shown)).toBe('1 other record moves too')
  expect(alongText(['r_1', 'r_2', 'r_3'], 'r_1', shown)).toBe('2 other records move too')
  expect(alongText(['r_1', 'r_9'], 'r_1', shown)).toBe('1 other record moves too, and this view does not show it')
  expect(alongText(['r_1', 'r_2', 'r_8', 'r_9'], 'r_1', shown)).toBe(
    '3 other records move too, and this view does not show 2 of them',
  )
})
test('how far a record slipped is said in words', () => {
  expect([0, 1, 5, -1, -2].map(slipText)).toEqual([
    'as planned',
    '1 day late',
    '5 days late',
    '1 day early',
    '2 days early',
  ])
})
