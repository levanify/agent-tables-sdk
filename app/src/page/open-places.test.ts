import { MemoryBase } from '@agent-tables/react'
import { expect, test, vi } from 'vitest'
import { askedAt, Places } from './places.ts'
import type { Me } from './server.ts'

const at = (address: string) => askedAt(new URL(address, 'http://localhost'))
test('an address asks for a base, a record, a page of its app, or for home', () => {
  const base = { at: 'base', id: 'b_1', part: undefined, record: undefined, isApp: false }
  expect(at('/')).toEqual({ at: 'home' })
  expect(at('/#app/')).toEqual({ at: 'home' })
  expect(at('/#b_1')).toEqual(base)
  expect(at('/#b_1/t_1/r_1')).toEqual({ ...base, part: 't_1', record: 'r_1' })
  expect(at('/#app/b_1/p_1')).toEqual({ ...base, part: 'p_1', isApp: true })
})
test('at /form/ and /embed/ nothing opens that needs an account', () => {
  expect(at('/form/b_1/m_1?prefill_Name=Ada#b_2')).toEqual({
    at: 'form',
    form: { address: '/api/forms/b_1/m_1', given: 'prefill_Name=Ada' },
    isAlone: true,
  })
  expect(at('/#form/b_1/m_1')).toMatchObject({ at: 'form', isAlone: false })
  expect(at('/embed/#view/abc-1')).toEqual({ at: 'view', token: 'abc-1', isAlone: true })
  expect(at('/#view/abc-1')).toEqual({ at: 'view', token: 'abc-1', isAlone: false })
  expect([at('/embed/#b_1'), at('/embed')]).toEqual([{ at: 'nothing' }, { at: 'nothing' }])
  expect(at('/embedded#b_1')).toMatchObject({ at: 'base' })
})

const ann: NonNullable<Me['person']> = { id: 'u_ann', name: 'Ann', email: 'ann@example.com' },
  signedIn: Me = { person: ann, organizations: [], isAlone: false }
/** A base in memory that says whether it was closed, and that can have edits on their way. */
class Kept {
  readonly close = vi.fn()
  readonly say = vi.fn()
  waiting = 0
  readonly #id: string
  readonly #inside = new MemoryBase()
  constructor(id: string) {
    this.#id = id
  }
  readonly view = () => ({ ...this.#inside.view(), id: this.#id, waiting: this.waiting })
}
function setUp(me: () => Promise<Me> = () => Promise.resolve(signedIn)) {
  const opening: Record<string, PromiseWithResolvers<Kept>> = {},
    view = { close: vi.fn() }
  const base = vi.fn((id: string) => {
    const next = Promise.withResolvers<Kept>()
    opening[id] = next
    return next.promise
  })
  const form = () => Promise.reject(new Error('This form is closed'))
  const places = new Places({ me, form, view: () => Promise.resolve(view), base })
  /** Lets the base that was asked for arrive. */
  const arrive = async (id: string): Promise<Kept> => {
    const kept = new Kept(id)
    await vi.waitUntil(() => opening[id] !== undefined)
    opening[id]?.resolve(kept)
    return kept
  }
  const go = (address: string) => places.go(at(address))
  return { places, go, arrive, base, view }
}
test('a base that arrives after somebody went on is closed, and the later one stays open', async () => {
  const { go, arrive } = setUp()
  const first = go('/#b_1')
  await vi.waitFor(() => undefined)
  const second = go('/#b_2'),
    later = await arrive('b_2')
  expect(await second).toMatchObject({ at: 'base', base: later, canShare: true })
  const earlier = await arrive('b_1')
  await first
  expect(earlier.close).toHaveBeenCalledOnce()
  expect(later.close).not.toHaveBeenCalled()
  // The later one is still the one that is open, so a link inside it does not load it again.
  expect(await go('/#b_2')).toMatchObject({ at: 'base', base: later })
})
test('a link to another place in the open base leaves it open, and counts as another turn', async () => {
  const { go, arrive, base } = setUp()
  const [, kept, shown] = await Promise.all([undefined, arrive('b_1'), go('/#b_1')])
  expect(shown).toMatchObject({ at: 'base', turn: 1 })
  expect(await go('/#b_1/t_1/r_gone')).toMatchObject({ at: 'base', turn: 2, start: undefined })
  expect(kept.say).toHaveBeenCalledWith('The record in this link is not in the base. It may have been deleted')
  expect(base).toHaveBeenCalledOnce()
  expect(kept.close).not.toHaveBeenCalled()
})
test('what waits in a base that was left still counts, until it is through', async () => {
  const { places, go, arrive } = setUp()
  const [kept] = await Promise.all([arrive('b_1'), go('/#b_1')])
  expect(places.isSending).toBe(false)
  kept.waiting = 1
  expect(places.isSending).toBe(true)
  expect(await go('/#')).toMatchObject({ at: 'home', person: ann })
  expect(kept.close).toHaveBeenCalledOnce()
  expect(places.isSending).toBe(true)
  kept.waiting = 0
  expect(places.isSending).toBe(false)
})
test('a view is closed when somebody goes on', async () => {
  const { go, view } = setUp()
  expect(await go('/#view/abc')).toEqual({ at: 'view', visited: view })
  await go('/')
  expect(view.close).toHaveBeenCalledOnce()
})
test('says why there is nothing, and lets people try again when the server does not answer', async () => {
  const { go } = setUp()
  expect(await go('/form/b_1/m_1')).toEqual({ at: 'nowhere', why: 'This form is closed', isAlone: true })
  expect(await go('/embed/')).toMatchObject({ at: 'nowhere', isAlone: true })
  expect(await setUp(() => Promise.reject(new Error('No connection'))).go('/#b_1')).toEqual({
    at: 'failed',
    why: 'No connection',
  })
  expect(await setUp(() => Promise.resolve({ ...signedIn, person: null })).go('/#b_1')).toEqual({ at: 'door' })
})
