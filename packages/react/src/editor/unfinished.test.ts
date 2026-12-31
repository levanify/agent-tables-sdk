import { emptyBase, idsFrom, isRefusal, type OpenForm, openForm, request } from '@agent-tables/engine'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { forgetUnfinished, keepUnfinished, readUnfinished } from './unfinished.ts'

const context = {
  id: idsFrom('unfinished'),
  by: 'u_ann',
  byName: 'Ann',
  isOwner: true,
  now: '2026-01-05T10:00:00.000Z',
}
function asked(): OpenForm {
  const done = request(
    emptyBase,
    [
      {
        edit: 'addTable',
        id: 't_1',
        name: 'Teas',
        fields: [
          { id: 'f_name', name: 'Name', kind: 'text' },
          { id: 'f_left', name: 'Left', kind: 'number' },
          { id: 'f_photo', name: 'Photo', kind: 'files' },
          { id: 'f_from', name: 'From', kind: 'text' },
        ],
      },
      {
        ...{ edit: 'addForm', id: 'm_1', table: 'Teas', name: 'Ask', open: true },
        questions: [{ field: 'Name' }, { field: 'Left' }, { field: 'Photo' }, { field: 'From', hidden: true }],
      },
    ],
    context,
    'owner',
  )
  if (isRefusal(done)) throw new Error(done.message)
  const open = openForm(done.base, 'm_1')
  if (isRefusal(open)) throw new Error(open.message)
  return open
}
const open = asked(),
  place = 'agent-tables /api/forms/a/m_1'
let kept: Map<string, string>
beforeEach(() => {
  kept = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  })
})
afterEach(() => vi.unstubAllGlobals())

test('answers that were not sent are there again after the page was closed, but no files and nothing hidden', () => {
  const answers = { f_name: 'Sencha', f_left: 0, f_photo: [{ id: 'x_1' }], f_from: 'shop', f_gone: 'x' }
  keepUnfinished(place, open, { answers, names: { r_1: 'Ada' } })
  expect(readUnfinished(place, open)).toEqual({ answers: { f_name: 'Sencha', f_left: 0 }, names: { r_1: 'Ada' } })
  expect(JSON.parse(kept.get(place) ?? '')).toEqual({ answers: { f_name: 'Sencha', f_left: 0 }, names: { r_1: 'Ada' } })
  forgetUnfinished(place)
  expect([kept.size, readUnfinished(place, open)]).toEqual([0, undefined])
})
test('what an earlier version kept opens, and only what the form still asks comes back', () => {
  kept.set(place, '{"answers":{"f_name":"Sencha","f_old":"x","f_photo":["x"]},"names":{},"version":1}')
  expect(readUnfinished(place, open)).toEqual({ answers: { f_name: 'Sencha' }, names: {} })
})
test.each(['', 'null', '{', '[]', '{"answers":{}}', '{"answers":[],"names":{}}', '{"answers":{},"names":{"r_1":1}}'])(
  'what is broken counts as nothing: %s',
  (text) => {
    kept.set(place, text)
    expect(readUnfinished(place, open)).toBeUndefined()
  },
)
test('a browser that keeps nothing does not stop the form', () => {
  const no = () => {
    throw new Error('Denied')
  }
  vi.stubGlobal('localStorage', { getItem: no, setItem: no, removeItem: no })
  keepUnfinished(place, open, { answers: { f_name: 'Sencha' }, names: {} })
  forgetUnfinished(place)
  expect(readUnfinished(place, open)).toBeUndefined()
})
