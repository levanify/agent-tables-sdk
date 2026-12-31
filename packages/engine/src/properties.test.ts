/** What has to hold for whatever people do, tried with random work. FAST_CHECK_RUNS says how often; the night does more. */
import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { ann, attempt, crm, made, tableNamed } from './base.testing.ts'
import { type Done, idsFrom, type RawEdit, request, together, undoOf } from './change.ts'
import { readCsv, tableFromCsv, writeCsv } from './csv.ts'
import { type Base, emptyBase, fieldsOf, inOrder, recordsOf } from './model.ts'
import { isRefusal, type Refusal } from './refusal.ts'
import { apply, type Json, meet, type Put, same, valueAt } from './tree.ts'

const numRuns = Number(process.env.FAST_CHECK_RUNS || 60)
const always = <Given extends [unknown, ...unknown[]]>(
  given: { [Part in keyof Given]: fc.Arbitrary<Given[Part]> },
  holds: (...given: Given) => void,
  runs = numRuns,
) =>
  fc.assert(
    fc.property(fc.tuple<Given>(...given), (all) => holds(...all)),
    { numRuns: runs },
  )

const field = fc.constantFrom('Name', 'Stage', 'Deal', 'Tags', 'Company', 'Active', 'Extra'),
  record = fc.constantFrom('r_ada', 'r_bob', 'r_cy', 'r_new', 'r_acme'),
  table = fc.constantFrom('People', 'People', 'People', 'Companies'),
  value = fc.oneof(
    fc.constantFrom('Lead', 'VIP', 'Acme', '2026-02-01', '', null, true, 7, -0.5, '=1+1'),
    fc.string({ maxLength: 8 }),
    fc.integer(),
  )
const values = fc.dictionary(field, value, { maxKeys: 3 })
/** One edit. Many do not fit the base, and those are refused. */
const anEdit: fc.Arbitrary<RawEdit> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      edit: fc.constant('setValues'),
      table,
      records: fc.tuple(fc.record({ id: record, values })),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      edit: fc.constant('addRecords'),
      table,
      records: fc.array(fc.record({ values }), { minLength: 1, maxLength: 3 }),
    }),
  },
  fc.record({
    edit: fc.constant('deleteRecords'),
    table,
    records: fc.uniqueArray(record, { minLength: 1, maxLength: 2 }),
  }),
  fc.record({
    edit: fc.constant('addField'),
    table,
    field: fc.record({ name: fc.constant('Extra'), kind: fc.constantFrom('text', 'number', 'checkbox', 'date') }),
  }),
  fc.record({ edit: fc.constant('changeField'), table, field, name: fc.constantFrom('Renamed', 'Extra', 'Name') }),
  fc.record({ edit: fc.constant('deleteField'), table, field }),
  fc.record({
    edit: fc.constant('addView'),
    table,
    name: fc.string({ minLength: 1, maxLength: 5 }),
    kind: fc.constantFrom('grid', 'gallery'),
  }),
  fc.record({ edit: fc.constant('addComment'), table, record, text: fc.string({ minLength: 1, maxLength: 9 }) }),
  fc.record({ edit: fc.constant('deleteTable'), table }),
)
const work = fc.array(anEdit, { minLength: 1, maxLength: 4 }),
  days = fc.array(work, { minLength: 1, maxLength: 4 })
let turn = 0
const does = (base: Base, edits: readonly RawEdit[], id = `property-${++turn}`): Done | Refusal =>
  request(base, edits, { id: idsFrom(id), now: '2026-01-05T10:00:00.000Z', ...ann }, 'owner')
/** Does what can be done of it, each edit by itself. */
function after(base: Base, edits: readonly RawEdit[]): { base: Base; steps: readonly Done[] } {
  const steps: Done[] = []
  let now = base
  for (const edit of edits) {
    const done = does(now, [edit])
    if (isRefusal(done)) continue
    steps.push(done)
    now = done.base
  }
  return { base: now, steps }
}
/** Without the notes of who changed a record last, which stay when a change is taken back. */
const plain = (base: Base): Json =>
  JSON.parse(JSON.stringify(base, (key, part) => (key === 'changed' || key === 'stamps' ? undefined : part)))
const isKept = (base: Base, puts: readonly Put[]) => {
  // Of two steps at one place, the later one counts, and so does what a later one put above it.
  for (const [index, { at, after }] of puts.entries()) {
    if (
      /\/(changed|stamps|ai)$/.test(at) ||
      puts.slice(index + 1).some((later) => meet([later], [{ at, before: null, after }]))
    )
      continue
    expect([at, valueAt(base as unknown as Json, at)]).toEqual([at, after])
  }
}

test('undoing what was done gives the base from before', async () => {
  let undone = 0
  await always([days, work], (earlier, edits) => {
    const { base } = after(crm, earlier.flat()),
      before = JSON.stringify(base),
      { base: next, steps } = after(base, edits)
    if (steps.length === 0) return
    const back = undoOf(next, { puts: together(steps) })
    if (isRefusal(back)) throw new Error(back.message)
    expect(plain(back.base)).toEqual(plain(base))
    expect(JSON.stringify(base), 'It was changed in place').toBe(before)
    undone++
  })
  expect(undone).toBeGreaterThan(numRuns / 4)
})

test('the saved steps give the same base everywhere, one by one and together', async () => {
  await always([days], (all) => {
    const { base, steps } = after(crm, all.flat())
    const replayed = steps.reduce<Base>((now, { puts }) => {
      const next = apply(now, JSON.parse(JSON.stringify(puts)) as readonly Put[])
      if (isRefusal(next)) throw new Error(next.message)
      return next
    }, crm)
    expect(same(replayed as unknown as Json, base as unknown as Json)).toBe(true)
    const once = apply(crm, together(steps))
    expect(isRefusal(once) ? once.message : plain(once)).toEqual(plain(base))
  })
})

test('the same edit gives the same steps and IDs, on the page as on the server', async () => {
  await always([work, fc.string({ minLength: 8, maxLength: 20 })], (edits, id) => {
    expect(does(crm, edits, id)).toEqual(does(crm, edits, id))
  })
})

test('two people who do not touch the same thing both keep what they wrote', async () => {
  let apart = 0
  // Only one pair in nine is apart, so with fewer there would be too few of them by chance.
  const runs = numRuns * 5
  await always(
    [work, work],
    (mine, theirs) => {
      const first = after(crm, theirs),
        second = does(first.base, mine),
        before = together(first.steps)
      if (isRefusal(second) || meet(second.puts, before)) return
      isKept(second.base, before)
      isKept(second.base, second.puts)
      // And each can still take back their own.
      const back = undoOf(second.base, { puts: before })
      if (!isRefusal(back)) isKept(back.base, second.puts)
      apart++
    },
    runs,
  )
  expect(apart).toBeGreaterThan(runs / 20)
})

const words = fc.string({
  maxLength: 12,
  unit: fc.constantFrom('a', 'é', '7', ' ', ',', ';', '"', '\t', "'", '=', '-', '\n', '\r\n'),
})
test('a text is the same after a trip through CSV', async () => {
  await always([fc.array(fc.tuple(words, words), { minLength: 1, maxLength: 5 })], (rows) => {
    const base = made(
      emptyBase,
      { edit: 'addTable', name: 'Notes', fields: ['One', 'Two'].map((name) => ({ name, kind: 'long' })) },
      { edit: 'addRecords', table: 'Notes', records: rows.map(([One, Two]) => ({ values: { One, Two } })) },
    )
    const notes = tableNamed(base, 'Notes'),
      kept = recordsOf(notes).map((row) => fieldsOf(notes).map(({ id }) => row.values[id] ?? ''))
    const read = readCsv(writeCsv(base, notes, recordsOf(notes)))
    expect(read).toEqual([['One', 'Two'], ...kept.filter((row) => row.some((one) => one !== ''))])
  })
})
test('a cell with nothing but a space in it is blank, also among numbers and dates', () => {
  const table = tableFromCsv('Teas', 't_teas', 'Name,Left,Since\nSencha,3,2026-01-02\nAssam, ,\t\n')
  expect(table).not.toHaveProperty('refused')
  if (isRefusal(table)) return
  const teas = tableNamed(made(emptyBase, ...table), 'Teas')
  expect(readCsv(writeCsv(made(emptyBase, ...table), teas, recordsOf(teas)))).toEqual([
    ['Name', 'Left', 'Since'],
    ['Sencha', '3', '2026-01-02'],
    ['Assam', '', ''],
  ])
})
test('whatever comes as CSV is read without breaking', async () => {
  await always(
    [fc.string({ maxLength: 60, unit: fc.constantFrom('a', '1', ',', '"', '\n', '\r', ';', '\t', '\uFEFF') })],
    (text) => {
      const read = readCsv(text)
      expect(read.every((row) => row.some((one) => one !== ''))).toBe(true)
      const table = tableFromCsv('Any', 't_any', text)
      const done = isRefusal(table) ? undefined : attempt(emptyBase, ...table)
      expect(done !== undefined && isRefusal(done) ? done.message : undefined).toBeUndefined()
    },
  )
})
/** Written as the grammar says. A type that does not fit is still refused. */
const { proper } = fc.letrec<{ proper: string }>((tie) => ({
  proper: fc.oneof(
    { maxDepth: 3, withCrossShrink: true },
    fc.constantFrom('{Name}', '{Deal}', '{Tags}', '{Active}', '"a"', '1', '.5', 'TRUE'),
    fc
      .tuple(tie('proper'), fc.constantFrom('+', '-', '*', '/', '&', '<=', '='), tie('proper'))
      .map(([left, sign, right]) => `(${left} ${sign} ${right})`),
    fc.tuple(tie('proper'), tie('proper'), tie('proper')).map((parts) => `IF(${parts.join(', ')})`),
    fc.tuple(tie('proper'), tie('proper')).map((parts) => `SUM(${parts.join(', ')})`),
    tie('proper').map((part) => `LEN(${part})`),
  ),
}))
const pieces = fc
  .array(
    fc.constantFrom(
      '{Name}',
      '{Deal}',
      '{',
      '}',
      '(',
      ')',
      ',',
      '+',
      '-',
      '*',
      '/',
      '&',
      '<=',
      '=',
      '"',
      '"a"',
      '1',
      '.5',
      'IF(',
      'SUM(',
      'LEN(',
      ' ',
      'TRUE',
      '\\',
    ),
    { maxLength: 12 },
  )
  .map((parts) => parts.join(''))
test('a formula is worked out or refused, and never breaks', async () => {
  let accepted = 0
  await always([fc.oneof(proper, pieces)], (written) => {
    const done = attempt(crm, {
      edit: 'addField',
      table: 'People',
      field: { name: 'Out', kind: 'formula', formula: written },
    })
    if (isRefusal(done)) {
      expect(done.message).not.toBe('')
      return
    }
    accepted++
    const people = tableNamed(done.base, 'People')
    expect(() => writeCsv(done.base, people, inOrder(people.records))).not.toThrow()
  })
  expect(accepted).toBeGreaterThan(numRuns / 20)
})
