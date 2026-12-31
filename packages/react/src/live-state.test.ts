import { type Change, emptyBase, type Waiting } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { type Command, type Message, type Model, modelOf, update } from './live-state.ts'

const start = modelOf({ title: 'Work', role: 'owner', limited: false, revision: 3 })
const edit = (changeId: string, says = `Do ${changeId}`): Waiting => ({
  ...{ changeId, says, baseRevision: 3, edits: [], at: '2026-01-05T10:00:00.000Z' },
})
const change = (changeId: string, revision: number): Change => ({
  ...{ id: `h_${changeId}`, changeId, revision, says: '', by: 'u_ann', byName: 'Ann', via: 'web' as const },
  ...{ at: '2026-01-05T10:00:00.000Z', puts: [], session: 'x' },
})
/** What happens one after another, with all commands as `what: who`. */
function after(model: Model, ...messages: readonly Message[]) {
  const did: string[] = []
  let now = model
  for (const message of messages) {
    const [next, commands] = update(now, message)
    now = next
    did.push(...commands.map(inShort))
  }
  return { now, did }
}
function inShort(command: Command): string {
  switch (command.do) {
    case 'send':
      return `send ${command.edit.changeId}`
    case 'take':
      return `take ${command.change.changeId}`
    case 'drop':
      return `drop ${command.changeId}`
    case 'step':
      return `step ${command.undoes}`
    case 'listen':
      return `listen after ${command.after}`
    case 'meet':
      return `meet ${command.people.join()}`
    default:
      return command.do
  }
}
const edited = (id: string): Message => ({ is: 'edited', edit: edit(id) }),
  savedAt = (id: string, revision: number): Message => ({ is: 'saved', changeId: id, change: change(id, revision) }),
  heard = (id: string, revision: number): Message => ({
    is: 'heard',
    event: { kind: 'changed', change: change(id, revision) },
  }),
  waits = ({ waiting }: Model) => waiting.map(({ changeId }) => changeId)

test('edits are sent one after another, each after the answer to the one before', () => {
  const one = after(start, edited('a'), edited('b'))
  expect([one.did, waits(one.now)]).toEqual([['send a'], ['a', 'b']])
  const two = after(one.now, savedAt('a', 4))
  expect([two.did, waits(two.now), two.now.done]).toEqual([['take a', 'send b'], ['b'], ['h_a']])
  const all = after(two.now, savedAt('b', 5))
  expect([all.did, all.now.sending, all.now.revision]).toEqual([['take b'], undefined, 5])
})
test('a change that comes over the line before its answer is taken once, and the next edit waits for the answer', () => {
  const one = after(start, edited('a'), edited('b'), heard('a', 4))
  expect([one.did, waits(one.now), one.now.done]).toEqual([['send a', 'take a'], ['b'], []])
  expect(after(one.now, savedAt('a', 4)).did).toEqual(['drop a', 'send b'])
})
test('an answer that is ahead of the changes of others waits for them', () => {
  const one = after(start, edited('a'), edited('b'), savedAt('a', 5))
  expect([one.did, waits(one.now), one.now.revision]).toEqual([['send a'], ['a', 'b'], 3])
  expect(after(one.now, heard('other', 4)).did).toEqual(['take other', 'take a', 'send b'])
})
test('an edit that is refused goes with a reason, and the next one is sent', () => {
  const { now, did } = after(start, edited('a'), edited('b'), {
    ...{ is: 'refused', changeId: 'a', why: 'It is gone', notice: 'n_1' },
  })
  expect([did, waits(now), now.done]).toEqual([['send a', 'drop a', 'send b'], ['b'], []])
  expect(now.notices).toEqual([{ id: 'n_1', message: '“Do a” was taken back. It is gone' }])
  expect(after(now, { is: 'forget', notice: 'n_1' }).now.notices).toEqual([])
})
test('no more than four notices are shown', () => {
  const said = ['1', '2', '3', '4', '5'].map((id): Message => ({ is: 'said', notice: id, message: id }))
  expect(after(start, ...said).now.notices.map(({ id }) => id)).toEqual(['2', '3', '4', '5'])
})
test('an undo waits for the edits before it, and a new edit ends what can be done again', () => {
  const asked = after(start, edited('a'), { is: 'step', way: 'undo', changeId: 's' })
  expect(asked.did).toEqual(['send a'])
  const saved = after(asked.now, savedAt('a', 4))
  expect(saved.did).toEqual(['take a', 'step h_a'])
  const undone = after(saved.now, { is: 'stepped', change: change('s', 5) })
  expect([undone.did, undone.now.done, undone.now.undone, undone.now.steps]).toEqual([['take s'], [], ['h_s'], []])
  const again = after(undone.now, { is: 'step', way: 'redo', changeId: 't' })
  expect(again.did).toEqual(['step h_s'])
  expect(after(again.now, { is: 'stepped', change: change('t', 6) }).now).toMatchObject({ done: ['h_t'], undone: [] })
  expect(after(undone.now, edited('b')).now.undone).toEqual([])
})
test('two undos at once undo two changes, and one too many does nothing', () => {
  const step = (changeId: string): Message => ({ is: 'step', way: 'undo', changeId }),
    { now, did } = after({ ...start, done: ['h_1', 'h_2'] }, step('s'), step('t'), step('u'))
  expect(did).toEqual(['step h_2'])
  const one = after(now, { is: 'stepped', change: change('s', 4) })
  expect(one.did).toEqual(['take s', 'step h_1'])
  const two = after(one.now, { is: 'step refused', why: 'Too late', notice: 'n_1' })
  expect([two.did, two.now.steps, two.now.done, two.now.undone]).toEqual([[], [], [], ['h_s']])
  expect(two.now.notices).toEqual([{ id: 'n_1', message: 'Too late' }])
})
test('an edit that is saved while an undo is on its way can be undone too', () => {
  const { now } = after(
    { ...start, done: ['h_1'] },
    { is: 'step', way: 'undo', changeId: 's' },
    edited('a'),
    savedAt('a', 4),
    { is: 'stepped', change: change('s', 5) },
  )
  expect([now.done, now.undone]).toEqual([['h_a'], ['h_s']])
})
test('what comes back from the trash can be undone', () => {
  const { now, did } = after({ ...start, undone: ['h_1'] }, { is: 'brought back', change: change('b', 4) })
  expect([did, now.done, now.undone]).toEqual([['take b'], ['h_b'], []])
})
test('the base is loaded once, not older than what made the page load it, and changes wait until then', () => {
  const anew = (revision: number): Message => ({ is: 'heard', event: { kind: 'anew', revision } })
  const waiting = after(start, edited('a'), anew(5), anew(7), heard('x', 6), savedAt('a', 8))
  expect([waiting.did, waiting.now.anew]).toEqual([['send a', 'load'], 7])
  const now = { title: 'New', role: 'editor' as const, limited: true, base: emptyBase }
  expect(after(waiting.now, { is: 'loaded', now: { ...now, revision: 6 } }).did).toEqual(['load'])
  const loaded = after(waiting.now, { is: 'loaded', now: { ...now, revision: 7 } })
  expect(loaded.did).toEqual(['anew', 'drop x', 'take a'])
  expect(loaded.now).toMatchObject({
    ...{ title: 'New', role: 'editor', limited: true, revision: 8, anew: undefined, early: {}, waiting: [] },
  })
})
test('the base is loaded again only if what this person sees of it changes', () => {
  const base = (role: 'editor' | 'viewer', limited: boolean): Message => ({
    ...{ is: 'heard', event: { kind: 'base', title: 'New', role, limited } },
  })
  expect(after(start, base('viewer', false))).toMatchObject({ did: ['may'], now: { role: 'viewer', title: 'New' } })
  expect(after(start, base('editor', true))).toMatchObject({ did: ['load'], now: { role: 'owner', title: 'New' } })
})
test('the line is opened again after what was heard last, or the page says why not', () => {
  const lost = after(start, heard('x', 4), { is: 'line lost', isOver: false })
  expect([lost.did, lost.now.connected]).toEqual([['take x'], false])
  const over = after(lost.now, { is: 'line lost', isOver: true })
  expect(over.did).toEqual(['look later'])
  expect(after(over.now, { is: 'looked', status: 200 }).did).toEqual(['listen after 4'])
  expect(after(over.now, { is: 'looked', status: undefined }).did).toEqual(['listen after 4'])
  expect(after(over.now, { is: 'looked', status: 401 })).toMatchObject({
    did: ['hang up'],
    now: { closed: 'signed_out' },
  })
  expect(after(over.now, { is: 'looked', status: 404 })).toMatchObject({
    did: ['hang up'],
    now: { closed: 'no_access' },
  })
  expect(after(over.now, { is: 'line opened' })).toMatchObject({ did: ['look at ai'], now: { connected: true } })
})
test('the page is connected again after an answer, but not while it hears nothing', () => {
  const lost = after(start, { is: 'line opened' }, edited('a'), { is: 'not reached' }).now
  expect(lost.connected).toBe(false)
  expect(after(lost, savedAt('a', 4)).now.connected).toBe(true)
  expect(after(lost, { is: 'line lost', isOver: false }, savedAt('a', 4)).now.connected).toBe(false)
  const refused: Message = { is: 'refused', changeId: 'a', why: 'No', notice: 'n_1' }
  expect(after(lost, refused).now.connected).toBe(true)
})
test('whoever has no access any more sends nothing, and what they wrote stays to be read', () => {
  const closed: Message = { is: 'heard', event: { kind: 'closed', why: 'no_access' } }
  const { now, did } = after(
    ...([start, edited('a'), edited('b'), { is: 'step', way: 'undo', changeId: 's' }, closed] as const),
  )
  expect([did, waits(now), now.closed, now.steps.length]).toEqual([['send a', 'hang up'], ['a', 'b'], 'no_access', 1])
  const over = after(now, { is: 'given up', what: 'send' }, { is: 'looked', status: 200 })
  expect([over.did, waits(over.now), over.now.steps]).toEqual([[], ['a', 'b'], []])
  // The answer to what was on its way still counts.
  expect(waits(after(now, savedAt('a', 4)).now)).toEqual(['b'])
})
test('whoever leaves writes nothing more, and what waits is still sent, one after another', () => {
  const { now, did } = after(
    ...([start, edited('a'), edited('b'), { is: 'step', way: 'undo', changeId: 's' }, { is: 'left' }] as const),
  )
  expect(did).toEqual(['send a', 'hang up'])
  // The change of somebody else that was first never comes.
  const one = after(now, savedAt('a', 5))
  expect([one.did, waits(one.now)]).toEqual([['drop a', 'send b'], ['b']])
  const two = after(one.now, { is: 'not reached' }, savedAt('b', 6))
  expect([two.did, waits(two.now)]).toEqual([['drop b', 'step h_b'], []])
  expect(after(two.now, { is: 'step', way: 'undo', changeId: 't' }).now.steps).toHaveLength(1)
  expect(after(one.now, { is: 'signed out' }, { is: 'given up', what: 'send' })).toMatchObject({ did: ['hang up'] })
})
test('other news', () => {
  const event = (one: Extract<Message, { is: 'heard' }>['event']): Message => ({ is: 'heard', event: one })
  const ben = { id: 'u_ben', name: 'Ben' }
  expect(after(start, event({ kind: 'people', people: [ben] }))).toMatchObject({
    did: ['meet u_ben'],
    now: { people: [ben] },
  })
  expect(after(start, event({ kind: 'watching', records: ['t_1/r_1'] })).now.watching).toEqual(new Set(['t_1/r_1']))
  expect(after(start, event({ kind: 'inbox' }), event({ kind: 'ai' }), { is: 'people known', people: {} }).did).toEqual(
    ['tell', 'look at ai', 'know'],
  )
})
