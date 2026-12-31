import { expect, test } from 'vitest'
import { worked } from '../../../engine/src/base.testing.ts'
import { dateShown } from './dates.ts'
import { linkTo, plainMarkdown, readMarkdown } from './markdown.ts'

test('headings, marks, links, lists, code and boxes are read', () => {
  expect(readMarkdown('# Plan\n\nSome **bold *and slanted*** `a*b` [site](https://example.com)')).toMatchObject([
    { kind: 'heading', level: 1, parts: ['Plan'] },
    { kind: 'lines' },
  ])
  expect(readMarkdown('a **b** _c_ `d`')).toEqual([
    {
      kind: 'lines',
      lines: [
        ['a ', { kind: 'bold', parts: ['b'] }, ' ', { kind: 'italic', parts: ['c'] }, ' ', { kind: 'code', text: 'd' }],
      ],
    },
  ])
  expect(readMarkdown('- [x] done\n- [ ] not\n  - in\n\n1. one\n\n```\n<b>\n```')).toMatchObject([
    { kind: 'list', numbered: false, items: [{ done: true }, { done: false }, { level: 1, done: undefined }] },
    { kind: 'list', numbered: true, items: [{ parts: ['one'] }] },
    { kind: 'code', text: '<b>' },
  ])
})
test('HTML stays text, and links go only to the web and email', () => {
  expect(readMarkdown('<img src=x onerror=alert(1)>')).toEqual([
    { kind: 'lines', lines: [['<img src=x onerror=alert(1)>']] },
  ])
  for (const bad of [
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'data:text/html,x',
    '//example.com',
    'java\tscript:x',
  ])
    expect(linkTo(bad)).toBeUndefined()
  expect(JSON.stringify(readMarkdown('[x](javascript:alert(1))'))).not.toContain('"to"')
  expect(linkTo('mailto:ann@example.com')).toBe('mailto:ann@example.com')
})
test('signs in ordinary words stay', () => {
  expect(plainMarkdown('snake_case_name and 2 * 3 * 4')).toBe('snake_case_name and 2 * 3 * 4')
  expect(plainMarkdown('# A\n**b** [c](https://x.example)\n- [x] d')).toBe('A b c ☑ d')
})
test('a long text full of open marks is read quickly', () => {
  const started = worked()
  for (const part of ['*', '[', '**a', '`', '[a](', '_a ', '*a **b ']) readMarkdown(part.repeat(100_000 / part.length))
  expect(worked() - started).toBeLessThan(3_000)
})
test('a date shows as its field says', () => {
  const field = { id: 'f_d', name: 'D', order: 1, kind: 'date', time: true } as const
  expect(dateShown(field, '2026-01-31T13:05')).toBe('2026-01-31 13:05')
  expect(dateShown({ ...field, look: 'dmy', half: true }, '2026-01-31T13:05')).toBe('31/01/2026 1:05 pm')
  expect(dateShown({ ...field, look: 'mdy', half: true }, '2026-01-31T00:05')).toBe('01/31/2026 12:05 am')
})
