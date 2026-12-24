import { expect, test } from 'vitest'
import { labelsThatFit } from './plot.tsx'

test('names below an axis never touch, however unevenly the days stand', () => {
  const names = [60, 75, 230, 260, 288].map((at) => ({ name: 'Week of 2026-12-14', at }))
  const wide = labelsThatFit(names, 300)
  expect(wide.map(({ index }) => index)).toEqual([0, 2])
  for (const { from, text } of wide) {
    expect(from).toBeGreaterThanOrEqual(0)
    expect(from + text.length * 6.4).toBeLessThanOrEqual(300)
  }
  expect(labelsThatFit(names, 170)).toHaveLength(1)
})
