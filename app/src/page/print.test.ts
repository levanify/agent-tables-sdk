import {
  type Base,
  emptyBase,
  idsFrom,
  isRefusal,
  query,
  type RawEdit,
  recordsOf,
  request,
  type Table,
  type View,
} from '@agent-tables/engine'
import { MemoryBase } from '@agent-tables/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { papers } from '../../../packages/react/src/editor/print/paper.ts'
import { PrintedRecords } from '../../../packages/react/src/editor/print/print-records.tsx'
import { PrintedView } from '../../../packages/react/src/editor/print/print-view.tsx'
import { PaperPart, Printing } from '../../../packages/react/src/editor/print/printing.tsx'
import type { Look } from '../../../packages/react/src/editor/views/look.ts'

const show = (element: ReactNode) => renderToStaticMarkup(element),
  nothing = () => undefined,
  count = (text: string, part: string) => text.split(part).length - 1
const context = { id: idsFrom('print'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const done = request(base, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const long = 'A sentence that is much longer than its column, and that has to show in full on paper.'
const day = (at: number) => new Date(Date.UTC(2026, 0, 1 + (at % 28))).toISOString().slice(0, 10)
const people = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_1',
    name: 'People',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Won'] },
      { id: 'f_deal', name: 'Deal', kind: 'number' },
      { id: 'f_day', name: 'Day', kind: 'date' },
      { id: 'f_note', name: 'Note', kind: 'long' },
    ],
  },
  {
    edit: 'addRecords',
    table: 't_1',
    // More than any view draws at once on a screen.
    records: Array.from({ length: 450 }, (_, at) => ({
      id: `r_${at}`,
      values: { Name: `Person ${at}.`, Stage: at % 2 === 0 ? 'Lead' : 'Won', Deal: 2, Day: day(at) },
    })),
  },
  { edit: 'setValues', table: 't_1', records: [{ id: 'r_1', values: { Note: long } }] },
  {
    edit: 'addView',
    table: 't_1',
    name: 'grid',
    kind: 'grid',
    group: 'Stage',
    filter: { rules: [{ field: 'Name', test: 'isNot', value: 'Person 3.' }] },
    summaries: { Deal: 'sum' },
  },
  { edit: 'addView', table: 't_1', name: 'kanban', kind: 'kanban', group: 'Stage', total: 'Deal' },
  { edit: 'addView', table: 't_1', name: 'gallery', kind: 'gallery' },
  { edit: 'addView', table: 't_1', name: 'list', kind: 'list' },
  { edit: 'addView', table: 't_1', name: 'calendar', kind: 'calendar', start: 'Day' },
  { edit: 'addView', table: 't_1', name: 'timeline', kind: 'timeline', start: 'Day' },
  { edit: 'addView', table: 't_1', name: 'lanes', kind: 'timeline', start: 'Day', group: 'Stage' },
  { edit: 'addView', table: 't_1', name: 'gantt', kind: 'gantt', start: 'Day' },
)
const find = (name: string): { readonly table: Table; readonly view: View } => {
  const table = people.tables.t_1,
    view = Object.values(table?.views ?? {}).find((one) => one.name === name)
  if (table === undefined || view === undefined) throw new Error(`No ${name}`)
  return { table, view }
}
const january: Look = { day: Date.UTC(2026, 0, 1) / 86_400_000 }
const host = new MemoryBase({ title: 'Base', base: people })
const printed = (name: string, look: Look = january, fields = ['f_stage', 'f_deal', 'f_day', 'f_note']) => {
  const { table, view } = find(name)
  return show(
    createElement(PrintedView, {
      host,
      base: people,
      table,
      view,
      rows: query(people, table, { filter: view.filter, sorts: view.sorts }),
      look,
      paper: papers.landscape,
      fields: new Set(fields),
    }),
  )
}

test('a grid prints every record that passes the filter, with headings, groups and sums', () => {
  const html = printed('grid')
  expect(count(html, 'Person ')).toBe(449)
  expect(html).not.toContain('Person 3.')
  expect(html).toContain('<thead>')
  expect(count(html, 'class="at-print-group"')).toBe(3)
  expect(html).toContain('225')
  expect(html).toContain('898')
  expect(html).toContain(long)
  expect(html).not.toMatch(/<button|<input/)
})
test('only the chosen fields print', () => {
  const html = printed('grid', january, ['f_note'])
  expect(html).toContain('>Note</th>')
  expect(html).not.toContain('>Deal</th>')
})
test.each(['kanban', 'gallery', 'list', 'timeline', 'lanes', 'gantt'])(
  'a %s prints all of its records, with nothing left to press for more',
  (name) => {
    const html = printed(name)
    for (const at of [0, 1, 200, 449]) expect(html).toContain(`Person ${at}.`)
    expect(html).not.toMatch(/Show more|Add a record|Add a card/)
  },
)
test('a calendar prints every record of its month, and only of that month', () => {
  const html = printed('calendar')
  expect(count(html, 'class="at-event"')).toBe(450)
  expect(html).not.toMatch(/\d+ more</)
  expect(printed('calendar', { day: Date.UTC(2026, 5, 1) / 86_400_000 })).not.toContain('class="at-event"')
  expect(printed('calendar', { ...january, scale: 'list' })).toContain('Person 449.')
  expect(printed('calendar', { ...january, scale: 'week' })).toContain('at-week')
})
test('a gantt prints the time that is on the screen, with the days on top of each page', () => {
  const html = printed('gantt')
  // 17 lines of 34 pixels fit under the days.
  expect(count(html, 'at-time-head')).toBe(Math.ceil(450 / 17))
  // All of the time fits beside the names.
  expect(html).toContain('width:960px')
  expect(printed('gantt', { day: Date.UTC(2030, 0, 1) / 86_400_000 })).toContain('No record has a date in this time')
  // Months without a record would only squeeze the others.
  expect(html).not.toMatch(/(?:April|May|June) 2026/)
})
test('records print with all of their fields, each on its own', () => {
  const { table } = find('grid'),
    rows = recordsOf(table).slice(0, 2),
    html = show(createElement(PrintedRecords, { base: people, table, rows, fields: new Set(['f_note']) }))
  expect(count(html, 'class="at-print-record"')).toBe(2)
  expect(html).toContain(long)
  expect(html).not.toContain('Deal')
})
test('it asks how to print first, and the page gets a title and its shape', () => {
  const asks = show(
    createElement(Printing, {
      title: 'People',
      about: '',
      start: 'portrait',
      count: 5_000,
      close: nothing,
      children: () => 'Content',
    }),
  )
  expect(asks).toContain('Print People')
  expect(asks).not.toContain('Content')
  const part = show(
    createElement(PaperPart, { title: 'People', about: '3 records', way: 'landscape', close: nothing, children: 'Hi' }),
  )
  expect(part).toContain('size: landscape')
  expect(part).toContain('<h1>People</h1><span>3 records</span>')
})
test('a table that is too wide goes on more pages, each with the names again', () => {
  const more = Array.from(
      { length: 20 },
      (_, at): RawEdit => ({
        edit: 'addField',
        table: 't_1',
        field: { name: `More ${at}.`, kind: 'text' },
      }),
    ),
    base = made(people, ...more),
    table = base.tables.t_1,
    view = Object.values(table?.views ?? {}).find(({ name }) => name === 'grid')
  if (table === undefined || view === undefined) throw new Error('No table')
  const html = show(
    createElement(PrintedView, {
      base,
      table,
      view,
      rows: recordsOf(table).slice(0, 2),
      host,
      look: {} as Look,
      paper: papers.landscape,
      fields: new Set(Object.keys(table.fields)),
    }),
  )
  const parts = count(html, '<table')
  expect(parts).toBeGreaterThan(1)
  expect(count(html, '>Name</th>')).toBe(parts)
  for (const { name } of Object.values(table.fields)) if (name !== 'Name') expect(count(html, `>${name}</th>`)).toBe(1)
})
