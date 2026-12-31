import { emptyBase, isRefusal, openForm, request } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { startWith, update } from './form-lock.ts'
import type { Opened } from './form-place.tsx'

function opened(name: string): Opened {
  const fields = [{ id: 'f_1', name: 'Name', kind: 'text' }]
  const made = request(
    emptyBase,
    [
      { edit: 'addTable', id: 't_1', name: 'Teas', fields },
      { edit: 'addForm', id: 'm_1', table: 'Teas', name, open: true, questions: [{ field: 'Name' }] },
    ],
    { id: () => 'x', by: 'u', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' },
    'owner',
  )
  if (isRefusal(made)) throw new Error(made.message)
  const open = openForm(made.base, 'm_1')
  if (open === undefined || isRefusal(open)) throw new Error('The form is not open')
  return { open, mostInFile: 1 }
}
test('a form with a password opens once the password was right', () => {
  const form = opened('Order')
  expect(startWith(form)).toEqual({ opened: form, pass: '', isLocked: false })
  const locked = startWith(undefined)
  expect(locked.isLocked).toBe(true)
  expect(update(locked, { is: 'unlocked', pass: 'p1', opened: form })[0]).toEqual({
    ...{ opened: form, pass: 'p1', isLocked: false },
  })
})
test('when the pass ends, the form stays as it is, also after the password was given again', () => {
  const form = opened('Order'),
    open = update(startWith(undefined), { is: 'unlocked', pass: 'p1', opened: form })[0],
    ended = update(open, { is: 'pass ended' })[0]
  expect(ended).toEqual({ ...open, isLocked: true })
  const again = update(ended, { is: 'unlocked', pass: 'p2', opened: opened('Changed') })[0]
  expect(again).toMatchObject({ pass: 'p2', isLocked: false })
  expect(again.opened).toBe(form)
})
