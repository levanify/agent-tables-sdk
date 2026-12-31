import { Schema } from 'effect'
import { describe, expect, test } from 'vitest'
import { attempt, crm, fieldNamed, made, tableNamed } from './base.testing.ts'
import { chartOf, dotsOf, figureOf, rowsOf } from './charts.ts'
import { describeBase } from './describe.ts'
import { mended } from './edits/forms.ts'
import { type Answers, asked, endOf, openForm, prefilled, submission } from './forms.ts'
import { nudged, placesOf, withPlace } from './layout.ts'
import {
  type Base,
  base as baseShape,
  type ChartWidget,
  type Dashboard,
  type Form,
  isChart,
  type Place,
} from './model.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'

const id = (name: string, base = crm) => fieldNamed(base, 'People', name).id
const option = (field: string, name: string, base = crm): string => {
  const one = fieldNamed(base, 'People', field)
  if (one.kind !== 'choice' && one.kind !== 'choices') throw new Error(`${field} has no options`)
  return one.options.find((each) => each.name === name)?.id ?? 'none'
}
const withForm = (questions: readonly object[], more: object = {}): Base =>
  made(crm, { edit: 'addForm', id: 'm_1', table: 'People', name: 'Ask us', open: true, questions, ...more })
function opened(base: Base) {
  const open = openForm(base, 'm_1')
  if (isRefusal(open)) throw new Error(open.message)
  return open
}
const questionNames = (base: Base, answers: Answers = {}) =>
  asked(opened(base), answers).pages.map((page) =>
    page.map(({ section, questions }) => [section?.heading, ...questions.map(({ field }) => field.name)]),
  )

describe('forms', () => {
  test('sections make pages, and one without a question left is not shown', () => {
    const base = withForm([
      { field: 'Name' },
      { heading: 'Your deal', page: true },
      { field: 'Stage' },
      { heading: 'More', text: 'Only for customers', page: true },
      { field: 'Deal', when: { field: 'Stage', test: 'is', value: 'Customer' } },
      { heading: 'Before you send', text: 'Read this', page: true },
    ])
    const text = ['Before you send']
    expect(questionNames(base)).toEqual([[[undefined, 'Name']], [['Your deal', 'Stage']], [text]])
    expect(questionNames(base, { [id('Stage')]: 'Customer' })).toEqual([
      [[undefined, 'Name']],
      [['Your deal', 'Stage']],
      [['More', 'Deal']],
      [text],
    ])
  })
  test('a question can wait for several answers, or for one of them', () => {
    const rules = [
      { field: 'Stage', test: 'is', value: 'Customer' },
      { field: 'Active', test: 'is', value: true },
    ]
    const last = (match: string, answers: Answers) =>
      questionNames(
        withForm([{ field: 'Stage' }, { field: 'Active' }, { field: 'Deal', when: { match, rules } }]),
        answers,
      )[0]?.[0]?.includes('Deal')
    const half = { [id('Stage')]: 'Customer' },
      both = { ...half, [id('Active')]: true }
    expect([last('all', half), last('all', both), last('any', {}), last('any', half)]).toEqual([
      false,
      true,
      false,
      true,
    ])
    expect(
      attempt(crm, {
        edit: 'addForm',
        table: 'People',
        name: 'Wrong',
        questions: [{ field: 'Deal', when: { match: 'all', rules } }, { field: 'Stage' }],
      }),
    ).toMatchObject({ message: 'Deal can only depend on a question before it' })
  })
  test('the address fills in answers, and a hidden question takes only those', () => {
    const base = withForm([
      { field: 'Name', required: true },
      { field: 'Stage', hidden: true, required: true },
      { field: 'Tags' },
      { field: 'Deal', hidden: true },
    ])
    const open = opened(base),
      from = (address: string) => prefilled(open, new URLSearchParams(address))
    expect(questionNames(base)).toEqual([[[undefined, 'Name', 'Tags']]])
    const answers = from(`prefill_name=Ada+L&prefill_${id('Stage')}=lead&prefill_Tags=VIP&prefill_Tags=Press`)
    expect(submission(open, answers)).toMatchObject({
      records: [
        {
          values: {
            [id('Name')]: 'Ada L',
            [id('Stage')]: option('Stage', 'Lead'),
            [id('Tags')]: [option('Tags', 'VIP'), option('Tags', 'Press')],
          },
        },
      ],
    })
    // Neither a wrong value nor a missing one stands in the way of sending.
    expect(from('prefill_Stage=Nothing&prefill_Deal=lots&prefill_Nowhere=1&Name=x')).toEqual({})
    for (const wrong of [{}, { [id('Stage')]: 'Nothing', [id('Deal')]: 'lots' }])
      expect(submission(open, { [id('Name')]: 'Ada', ...wrong })).toEqual({
        edit: 'addRecords',
        table: 't_people',
        records: [{ values: { [id('Name')]: 'Ada' } }],
      })
  })
  test('only the options a question offers can be seen or picked', () => {
    const base = withForm([{ field: 'Stage', options: ['Lead', 'Customer'], look: 'buttons' }]),
      open = opened(base)
    expect(JSON.stringify(open)).not.toContain('Lost')
    expect(submission(open, { [id('Stage')]: option('Stage', 'Lost') })).toMatchObject({ refused: 'invalid' })
    expect(submission(open, { [id('Stage')]: 'Lead' })).toMatchObject({ edit: 'addRecords' })
    expect(
      attempt(crm, { edit: 'addForm', table: 'People', name: 'No', questions: [{ field: 'Name', look: 'buttons' }] }),
    ).toMatchObject({ message: 'Name has no options to choose from' })
  })
  test('deleting an option or a field leaves a form that works and can be changed', () => {
    const base = withForm([
      { field: 'Name' },
      { field: 'Stage', required: true, options: ['Lead'] },
      { field: 'Active', when: { field: 'Stage', test: 'is', value: 'Lead' } },
      {
        field: 'Deal',
        when: {
          match: 'all',
          rules: [
            { field: 'Stage', test: 'is', value: 'Lead' },
            { field: 'Name', test: 'filled' },
          ],
        },
      },
    ])
    const less = made(base, { edit: 'changeField', table: 'People', field: 'Stage', options: ['Customer'] })
    expect(submission(opened(less), { [id('Name')]: 'Ada' })).toMatchObject({ edit: 'addRecords' })
    const changed = made(less, { edit: 'changeForm', form: 'Ask us', name: 'Ask again' }),
      form = changed.forms.m_1 as Form
    expect(form.questions).toMatchObject([
      { field: id('Name') },
      { field: id('Stage'), options: [] },
      { field: id('Active'), when: { field: id('Stage'), test: 'is' } },
      { field: id('Deal'), when: { match: 'all', rules: [{ field: id('Stage') }, { field: id('Name') }] } },
    ])
    // Nobody can pick the option any more, so what depends on it is not asked, before and after the change.
    for (const one of [less, changed])
      expect(asked(opened(one), { [id('Name')]: 'Ada' }).questions.map(({ field }) => field.name)).toEqual(['Name'])
    const without = made(base, { edit: 'deleteField', table: 'People', field: 'Stage' })
    expect(submission(opened(without), { [id('Name')]: 'Ada' })).toMatchObject({ edit: 'addRecords' })
    made(without, { edit: 'changeForm', form: 'Ask us', name: 'Ask again' })
    // Moved to the end, the first question can no longer decide about the others.
    const { questions } = base.forms.m_1 as Form
    expect(mended(base, 't_people', [...questions.slice(1), ...questions.slice(0, 1)])[2]).toMatchObject({
      when: { field: id('Stage') },
    })
  })
  test('a form ends at its date or its number of answers', () => {
    const base = withForm([{ field: 'Name' }], { limit: 2, closes: '2026-01-31T18:00:00+08:00' }),
      form = base.forms.m_1 as Form
    expect(form.closes).toBe('2026-01-31T10:00:00.000Z')
    expect(endOf(form, 1, '2026-01-31T09:59:59Z')).toBeUndefined()
    expect(endOf(form, 2, '2026-01-01T00:00:00Z')).toMatchObject({ message: 'This form has all the answers it takes' })
    expect(endOf(form, 0, '2026-01-31T10:00:00Z')).toMatchObject({ message: 'This form closed on 2026-01-31' })
    const never = made(base, { edit: 'changeForm', form: 'Ask us', limit: null, closes: null }).forms.m_1
    expect(never).not.toHaveProperty('limit')
    expect(never).not.toHaveProperty('closes')
  })
  test('people are sent on only to a safe address', () => {
    for (const next of ['http://example.com', 'javascript:alert(1)', '/here', 'https:nothing'])
      expect(attempt(withForm([{ field: 'Name' }]), { edit: 'changeForm', form: 'Ask us', next })).toMatchObject(
        next === 'https:nothing' ? {} : { message: expect.stringContaining('https://') },
      )
    expect(withForm([{ field: 'Name' }], { next: 'https://example.com/hi' }).forms.m_1?.next).toBe(
      'https://example.com/hi',
    )
  })
  test('a mistake in a question is said in words that help', () => {
    const say = (question: object) => {
      const done = attempt(crm, { edit: 'addForm', table: 'People', name: 'No', questions: [question] })
      return isRefusal(done) ? done.message : ''
    }
    expect(say({ field: 'Name', requird: true })).toContain('requird')
    expect(say({ field: 'Name', required: 'x' })).toContain('required')
    expect(say({ heading: 'Hi', pages: true })).toContain('pages')
    expect(say({ field: 'Name', when: { field: 'Stage', test: 'iz' } })).toContain('"isNot"')
  })
})

const show = (widget: object, base = crm) => {
  const next = made(base, {
    edit: 'addDashboard',
    id: 'd_1',
    name: 'Overview',
    widgets: [{ id: 'g_1', title: 'W', table: 'People', ...widget }],
  })
  const of = next.dashboards.d_1?.widgets[0] as ChartWidget,
    table = tableNamed(next, 'People')
  return { base: next, table, widget: of, rows: rowsOf(next, table, of) }
}
const chart = (widget: object, base = crm) => {
  const { base: next, table, widget: of, rows } = show(widget, base)
  return chartOf(next, table, of, rows)
}
const calls = made(crm, {
  edit: 'addRecords',
  table: 'People',
  records: [
    { values: { Name: 'Di', Stage: 'Lead', Deal: 50, 'Next call': '2026-02-28' } },
    { values: { Name: 'Ed', Stage: 'Customer', Deal: 70, 'Next call': '2026-05-04' } },
  ],
})

describe('charts', () => {
  test('dates go together by period, and a quiet month still shows', () => {
    const by = (every: string) =>
      chart({ kind: 'line', by: 'Next call', every }, calls).points.map(({ name, value }) => [name, value])
    expect(by('month')).toEqual([
      ['Dec 2025', 1],
      ['Jan 2026', 0],
      ['Feb 2026', 2],
      ['Mar 2026', 0],
      ['Apr 2026', 0],
      ['May 2026', 1],
    ])
    expect(by('quarter').map(([name]) => name)).toEqual(['Q4 2025', 'Q1 2026', 'Q2 2026'])
    expect(by('year')).toEqual([
      ['2025', 1],
      ['2026', 3],
    ])
    // 31 December 2025 is a Wednesday.
    expect(by('week')[0]).toEqual(['Week of 2025-12-29', 1])
  })
  test('a second field splits each bar, and keeps its place under a filter', () => {
    const wide = { kind: 'columns', by: 'Active', split: 'Stage', stacked: true }
    const all = chart(wide, calls),
      some = chart(
        { ...wide, filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Customer' }] } },
        calls,
      )
    expect(all.series.map(({ name, slot }) => [name, slot])).toEqual([
      ['Lead', 1],
      ['Customer', 2],
      ['Lost', 3],
      ['Blank', 4],
    ])
    expect(some.series).toEqual(all.series)
    expect(some.points[0]?.parts.map(({ value }) => value)).toEqual([0, 2, 0, 0])
    expect(
      attempt(crm, {
        edit: 'addDashboard',
        name: 'X',
        widgets: [{ ...wide, title: 'W', table: 'People', measure: { how: 'average', field: 'Deal' } }],
      }),
    ).toMatchObject({ message: expect.stringContaining('only counts and sums add up') })
  })
  test('sorting and the first few, where a ring adds up the rest', () => {
    const names = (widget: object) => chart({ by: 'Stage', ...widget }, calls).points.map(({ name }) => name)
    expect(names({ kind: 'bars' })).toEqual(['Lead', 'Customer', 'Lost', 'Blank'])
    expect(names({ kind: 'bars', sort: 'smallest' })).toEqual(['Lost', 'Blank', 'Lead', 'Customer'])
    const top = { by: 'Name', top: 2, measure: { how: 'sum', field: 'Deal' } }
    expect(chart({ kind: 'bars', ...top }, calls)).toMatchObject({
      points: [{ name: 'Bob' }, { name: 'Ada' }],
      more: 3,
    })
    expect(chart({ kind: 'donut', ...top }, calls).points.at(-1)).toMatchObject({ name: 'Other', text: '$120.00' })
  })
  test('a number shows its target and the period before', () => {
    const { base, table, widget, rows } = show(
      {
        kind: 'number',
        measure: { how: 'sum', field: 'Deal' },
        target: 300,
        compare: { field: 'Next call', every: 'quarter' },
      },
      calls,
    )
    expect(figureOf(base, table, widget, rows, '2026-03-15')).toMatchObject({
      text: '$150.10',
      target: { text: '$300.00', share: 150.1 / 300 },
      before: { now: 'Q1 2026', earlier: 'Q4 2025', text: '$0.00', change: undefined },
    })
    expect(figureOf(base, table, widget, rows, '2026-06-30').before?.change).toBeCloseTo((70 - 150.1) / 150.1)
  })
  test('a scatter places records by two fields, and leaves out those without both', () => {
    const { base, table, widget, rows } = show({ kind: 'scatter', x: 'Next call', y: 'Deal', split: 'Stage' }, calls)
    const { dots } = dotsOf(base, table, widget, rows)
    expect(dots.map(({ texts, slot }) => [...texts, slot])).toEqual([
      ['2026-02-01', '$100.10', 1],
      ['2026-02-28', '$50.00', 1],
      ['2026-05-04', '$70.00', 2],
    ])
  })
  test('a filter of the dashboard counts for every widget of its table', () => {
    const { base, table, widget } = show({ kind: 'number' })
    const next = made(base, {
      edit: 'changeDashboard',
      dashboard: 'Overview',
      filters: [{ table: 'People', filter: { rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] } }],
    })
    expect(rowsOf(next, table, widget, next.dashboards.d_1?.filters)).toHaveLength(1)
    expect(describeBase(next).dashboards[0]?.filters).toEqual([
      { table: 'People', filter: { match: 'all', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] } },
    ])
    const cleared = made(next, { edit: 'changeDashboard', dashboard: 'Overview', filters: [] })
    expect(cleared.dashboards.d_1).not.toHaveProperty('filters')
    const gone = made(next, { edit: 'deleteTable', table: 'People' })
    expect(made(gone, { edit: 'changeDashboard', dashboard: 'Overview', name: 'O' }).dashboards.d_1).not.toHaveProperty(
      'filters',
    )
  })
})

describe('dashboards', () => {
  const widgets = [
    { title: 'Note', kind: 'text', text: '# Hi' },
    {
      title: 'A',
      kind: 'columns',
      table: 'People',
      by: 'Stage',
      split: 'Active',
      stacked: true,
      sort: 'largest',
      top: 3,
    },
    { title: 'B', kind: 'scatter', table: 'People', x: 'Deal', y: 'Deal', place: { x: 6, y: 2, w: 6, h: 4 } },
    {
      title: 'C',
      kind: 'list',
      table: 'People',
      fields: ['Name', 'Deal'],
      sorts: [{ field: 'Deal', down: true }],
      filter: { match: 'any', rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
    },
    { title: 'D', kind: 'number', table: 'People', target: 9, compare: { field: 'Next call', every: 'month' } },
    { title: 'E', kind: 'pivot', table: 'People', by: 'Next call', every: 'year', split: 'Stage' },
  ]
  test('an agent reads every setting, and can write it back', () => {
    const base = made(crm, { edit: 'addDashboard', id: 'd_1', name: 'O', widgets }),
      read = describeBase(base).dashboards[0]
    expect(read?.widgets).toMatchObject(widgets)
    const again = made(crm, { edit: 'addDashboard', id: 'd_1', name: 'O', widgets: read?.widgets })
    expect(again.dashboards).toEqual(base.dashboards)
    const form = made(base, {
      edit: 'addForm',
      id: 'm_1',
      table: 'People',
      name: 'F',
      cover: 'teal',
      next: 'https://example.com/',
      again: false,
      limit: 5,
      closes: '2026-01-31T18:00:00.000Z',
      questions: [
        { heading: 'Hello', text: 'You', page: true },
        { field: 'Stage', required: false, options: ['Lead'], look: 'buttons', hidden: false, help: 'Which' },
        { field: 'Deal', required: true, when: { match: 'any', rules: [{ field: 'Stage', test: 'filled' }] } },
      ],
    })
    const { id: _id, table: _table, ...parts } = describeBase(form).forms[0] ?? {}
    expect(parts).toMatchObject({ cover: 'teal', limit: 5, again: false })
    expect(attempt(form, { edit: 'changeForm', form: 'F', ...parts })).toMatchObject({ refused: 'no_change' })
  })
  test('a setting that does not fit the kind is refused', () => {
    const say = (widget: object) => {
      const done = attempt(crm, {
        edit: 'addDashboard',
        name: 'O',
        widgets: [{ title: 'W', table: 'People', ...widget }],
      })
      return isRefusal(done) ? done.message : ''
    }
    expect(say({ kind: 'bars', by: 'Stage', target: 1 })).toBe('"W" is a bars, which has no "target"')
    expect(say({ kind: 'scatter', x: 'Deal' })).toBe('"W" needs an x and a y field')
    expect(say({ kind: 'number', compare: { field: 'Name', every: 'day' } })).toBe('Name is not a date')
    expect(say({ kind: 'number', table: undefined })).toBe('"W" needs a table')
  })
  test('a widget that lost its field stays, and the others can still be changed and moved', () => {
    const base = made(
      made(crm, { edit: 'addDashboard', id: 'd_1', name: 'O', widgets }),
      { edit: 'deleteField', table: 'People', field: 'Stage' },
      { edit: 'deleteField', table: 'People', field: 'Deal' },
    )
    const kept = (base.dashboards.d_1 as Dashboard).widgets,
      place = { x: 0, y: 0, w: 5, h: 5 }
    const next = made(base, {
      edit: 'changeDashboard',
      dashboard: 'O',
      widgets: kept.map((one) => ({ ...one, place })),
    }).dashboards.d_1 as Dashboard
    expect(next.widgets).toEqual(kept.map((one) => ({ ...one, place })))
    const table = tableNamed(base, 'People')
    for (const widget of kept) if (isChart(widget)) chartOf(base, table, widget, rowsOf(base, table, widget))
    expect(describeBase(base).dashboards[0]?.widgets).toHaveLength(6)
  })
  test('bases from before open as they were', () => {
    const old = {
      ...crm,
      forms: {
        m_1: {
          id: 'm_1',
          name: 'F',
          order: 1,
          table: 't_people',
          intro: '',
          thanks: 'Thanks',
          open: true,
          questions: [
            { field: id('Name'), required: true },
            { field: id('Deal'), required: false, when: { field: id('Name'), test: 'filled' } },
          ],
        },
      },
      dashboards: {
        d_1: {
          id: 'd_1',
          name: 'D',
          order: 1,
          widgets: [
            { id: 'g_1', title: 'N', kind: 'number', table: 't_people', measure: { how: 'count' }, wide: false },
            {
              id: 'g_2',
              title: 'P',
              kind: 'pie',
              table: 't_people',
              by: id('Stage'),
              measure: { how: 'count' },
              wide: true,
            },
          ],
        },
      },
    }
    const base = stored(baseShape)(old)
    expect(base).toEqual(old)
    expect(asked(opened(base), { [id('Name')]: 'A' }).questions).toHaveLength(2)
    expect(placesOf((base.dashboards.d_1 as Dashboard).widgets)).toHaveLength(2)
    expect(Schema.is(Schema.Json)(describeBase(base))).toBe(true)
  })
})

describe('the layout', () => {
  const four = [
    { id: 'a', place: { x: 0, y: 0, w: 6, h: 4 } },
    { id: 'b', place: { x: 6, y: 0, w: 6, h: 2 } },
    { id: 'c', place: { x: 6, y: 2, w: 6, h: 2 } },
    { id: 'd', place: { x: 0, y: 4, w: 12, h: 3 } },
  ]
  const at = (items: readonly { id: string; place: Place }[], id: string) => items.find((one) => one.id === id)?.place
  const cover = (items: readonly { place: Place }[]) =>
    items.some(({ place: a }, i) =>
      items.some(
        ({ place: b }, j) => i < j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h,
      ),
    )
  test('widgets never cover each other or leave the grid', () => {
    let items: readonly { id: string; place: Place }[] = four
    for (let turn = 0; turn < 300; turn++) {
      const pick = (size: number) => (turn * 7919) % size
      items = withPlace(items, 'abcd'[turn % 4] ?? 'a', { x: pick(15) - 2, y: pick(17) - 2, w: pick(14), h: pick(9) })
      expect(cover(items)).toBe(false)
      expect(items.every(({ place: { x, w, h, y } }) => x >= 0 && y >= 0 && w >= 2 && h >= 2 && x + w <= 12)).toBe(true)
    }
  })
  test('one press of a key always goes somewhere if there is somewhere to go', () => {
    expect(at(nudged(four, 'b', { y: 1 }), 'b')).toMatchObject({ x: 6, y: 2 })
    expect(at(nudged(four, 'd', { y: -1 }), 'd')?.y).toBeLessThan(4)
    expect(at(nudged(four, 'a', { x: 1 }), 'a')).toMatchObject({ x: 1 })
    expect(at(nudged(four, 'b', { w: -1 }), 'b')).toMatchObject({ w: 5 })
    expect(nudged(four, 'a', { x: -1 })).toBe(four)
  })
})
