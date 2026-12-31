import { readFile } from 'node:fs/promises'
import {
  type Base,
  cell,
  emptyBase,
  fieldsOf,
  idsFrom,
  isRefusal,
  type RawEdit,
  recordsOf,
  request,
  textOf,
} from '@agent-tables/engine'
import { BaseEditor, type Extension, type ExtensionProps, MemoryBase } from '@agent-tables/react'
import { RegistryProvider } from '@effect/atom-react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { DashboardScreen } from '../../../packages/react/src/editor/screens/dashboard.tsx'
import { editorNow, startWith } from '../../../packages/react/src/editor/state.ts'
import { CellActions, ExtensionsHere, ExtensionView, Guard } from '../../../packages/react/src/extensions/extension.tsx'
import { ExtensionList } from '../../../packages/react/src/extensions/extension-list.tsx'
import { aboutFields } from './about-fields.ts'
import { changesOf, cleanEdits, cleaned, splitEdits, splitOf, textFields } from './clean.ts'
import { cleanText } from './clean-text.tsx'
import { describeTable } from './describe-table.tsx'
import { tickAll } from './example.tsx'

const context = {
  id: idsFrom('extensions'),
  by: 'u_ann',
  byName: 'Ann',
  isOwner: true,
  now: '2026-01-05T10:00:00.000Z',
}
function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const done = request(base, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const names = [' ada  lovelace', 'BOB STONE', 'Cy', 'Dee, Ann', 'dora', 'Eve', 'Flo', 'Gus', 'Hal', 'cy'],
  people = made(
    emptyBase,
    {
      edit: 'addTable',
      id: 't_1',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_deal', name: 'Deal', kind: 'number' },
        { id: 'f_day', name: 'Day', kind: 'date' },
        { id: 'f_done', name: 'Done', kind: 'checkbox' },
        { id: 'f_team', name: 'Team', kind: 'text' },
      ],
    },
    {
      edit: 'addRecords',
      table: 't_1',
      records: names.map((name, at) => ({
        id: `r_${at}`,
        values: {
          Deal: at === 9 ? 90_000 : 10 + at,
          Day: at === 8 ? '1926-01-01' : `2026-01-1${at}`,
          Team: at < 5 ? 'North' : at === 6 ? 'north' : null,
          Name: name,
        },
      })),
    },
    { edit: 'addDashboard', id: 'd_1', name: 'Overview' },
  )
const table = (base = people) => {
  const found = base.tables.t_1
  if (found === undefined) throw new Error('No table')
  return found
}
const field = (name: string, base = people) => {
  const found = fieldsOf(table(base)).find((one) => one.name === name)
  if (found === undefined) throw new Error(`No field ${name}`)
  return found
}
const [view] = Object.values(table().views)
const nothing = () => undefined
const show = (element: ReactNode) => renderToStaticMarkup(element)
/** Draws something as if it stood in an editor with these extensions. */
const within = (list: readonly Extension[], element: ReactNode, chosen: readonly string[] = [], base = people) => {
  const start = { ...startWith(undefined), picked: { view: view?.id ?? '', records: chosen } },
    here = createElement(
      ExtensionsHere,
      {
        value: {
          list,
          common: {
            base,
            role: 'owner',
            mayWrite: () => true,
            mayBuild: true,
            me: { id: 'u_ann', name: 'Ann' },
            edit: () => true,
            say: nothing,
            open: nothing,
          },
          screen: { table: table(base), view },
        },
      },
      element,
    )
  return createElement(RegistryProvider, { initialValues: [[editorNow, start]] }, here)
}

test('a table is described with counts, blanks and the values that stand out', () => {
  const about = new Map(aboutFields(people, table(), recordsOf(table())).map((one) => [one.field.name, one]))
  expect(about.get('Team')).toMatchObject({ filled: 6, blank: 4, different: 2, facts: ['Most used: North (5)'] })
  expect(about.get('Team')?.odd).toEqual([{ record: 'r_6', value: 'north', why: 'mostly written “North”' }])
  expect(about.get('Deal')?.odd).toMatchObject([{ record: 'r_9', why: 'far above the others' }])
  expect(about.get('Deal')?.facts[0]).toBe('From 10 to 90,000')
  expect(about.get('Day')?.odd).toMatchObject([{ record: 'r_8', why: 'far below the others' }])
  expect(about.get('Done')).toMatchObject({ filled: 0, blank: 10, odd: [] })
  expect(aboutFields(people, table(), [])[0]).toMatchObject({ filled: 0, blank: 0, facts: [], odd: [] })
})
test('text is cleaned up in the way that is asked', () => {
  expect(cleaned('  ada   lovelace \n  x  ', 'trim')).toBe('ada lovelace\nx')
  expect(cleaned('BOB o’neil-STONE', 'title')).toBe('Bob O’neil-Stone')
  expect(cleaned('élan VITAL', 'sentence')).toBe('Élan vital')
  expect(cleaned('Ab', 'upper')).toBe('AB')
  expect(cleaned('Ab', 'lower')).toBe('ab')
})
test('only what changes is written, and the edits are ones the base takes', () => {
  const changes = changesOf(recordsOf(table()), field('Name'), 'title')
  expect(changes.map(({ record }) => record)).not.toContain('r_2')
  const after = made(people, ...cleanEdits(table(), field('Name'), changes))
  expect(table(after).records.r_1?.values.f_name).toBe('Bob Stone')
  expect(textFields(table()).map(({ name }) => name)).toEqual(['Name', 'Team'])
})
test('a field splits into new ones, and stays as it is', () => {
  const split = splitOf(table(), recordsOf(table()), field('Name'), ',')
  if (split === undefined) throw new Error('Nothing to split')
  expect(split.names).toEqual(['Name 1', 'Name 2'])
  let count = 0
  const after = made(people, ...splitEdits(table(), split, () => `new${count++}`)),
    read = (record: string, name: string) => {
      const row = table(after).records[record]
      return row === undefined
        ? ''
        : textOf(after, field(name, after), cell(after, table(after), row, field(name, after)))
    }
  expect([read('r_3', 'Name'), read('r_3', 'Name 1'), read('r_3', 'Name 2')]).toEqual(['Dee, Ann', 'Dee', 'Ann'])
  expect(read('r_2', 'Name 1')).toBe('Cy')
  expect(splitOf(table(), recordsOf(table()), field('Name'), ';')).toBeUndefined()
  const many = made(people, {
    edit: 'setValues',
    table: 't_1',
    records: [{ id: 'r_2', values: { Name: 'a b c d e f g' } }],
  })
  expect(
    splitOf(table(many), recordsOf(table(many)), field('Name'), ' ')?.records.find(({ record }) => record === 'r_2')
      ?.parts,
  ).toEqual(['a', 'b', 'c', 'd', 'e f g'])
})
test('the panel lists the extensions, and one alone opens at once', () => {
  const list = show(
    within(
      [describeTable, cleanText],
      createElement(ExtensionList, { list: [describeTable, cleanText], close: nothing }),
    ),
  )
  expect(list).toContain('Describe this table')
  expect(list).toContain('Clean up text')
  const one = show(within([describeTable], createElement(ExtensionList, { list: [describeTable], close: nothing })))
  expect(one).toContain('10 records, 5 fields')
  expect(one).toContain('6 filled, 4 blank, 2 different')
  const clean = show(within([cleanText], createElement(ExtensionList, { list: [cleanText], close: nothing })))
  expect(clean).toMatch(/1 record would change|Nothing to change/)
})
test('the example of the documentation is the file that runs here', async () => {
  const from = (path: string) => readFile(new URL(path, import.meta.url), 'utf8')
  const [doc, example] = await Promise.all([from('../../../docs/extensions.md'), from('./example.tsx')])
  expect(doc).toContain(`\`\`\`tsx\n${example}\`\`\``)
  const panel = createElement(ExtensionList, { list: [tickAll], close: nothing })
  expect(show(within([tickAll], panel))).toContain('Choose some records in the grid first.')
  const chosen = show(within([tickAll], panel, ['r_1', 'r_gone']))
  expect(chosen).toContain('BOB STONE')
  expect(chosen).toContain('Tick Done')
})
test('the editor puts each part of an extension in its place', () => {
  const Board = ({ rows }: ExtensionProps) => createElement('p', null, `${rows.length} on the board`)
  const board: Extension = { id: 'board', name: 'Board', view: Board, widget: Board }
  const host = new MemoryBase({ base: people })
  const page = show(
    createElement(BaseEditor, { host, start: { table: 't_1', record: 'r_1' }, extensions: [tickAll, board] }),
  )
  expect(page).toContain('aria-label="Extensions"')
  expect(page).toContain('4 of 5 fields are filled')
  expect(page).toContain('>Board</button>')
  expect(show(createElement(BaseEditor, { host }))).not.toContain('aria-label="Extensions"')
  expect(
    show(
      within(
        [board],
        view === undefined ? null : createElement(ExtensionView, { extension: board, table: table(), view }),
      ),
    ),
  ).toContain('10 on the board')
})
test('a button for a cell shows only where it fits, and one that breaks is left out', () => {
  const row = table().records.r_1
  if (row === undefined) throw new Error('No record')
  const bad: Extension = {
    id: 'bad',
    name: 'Bad',
    cellAction: {
      says: 'Break',
      fits: () => {
        throw new Error('No')
      },
      run: nothing,
    },
  }
  const buttons = (name: string) => {
    const at = { base: people, table: table(), row, field: field(name), value: cell(people, table(), row, field(name)) }
    return show(within([tickAll, bad], createElement(CellActions, at)))
  }
  expect(buttons('Name')).toContain('Copy')
  expect(buttons('Name')).not.toContain('Break')
  expect(buttons('Done')).toBe('')
})
test('a broken extension shows a message in its place', () => {
  const guard = new Guard({ name: 'Board', children: 'fine' })
  expect(guard.render()).toBe('fine')
  guard.state = Guard.getDerivedStateFromError(new Error('No such thing'))
  const html = show(guard.render())
  expect(html).toContain('“Board” stopped working. The rest of the page is fine.')
  expect(html).toContain('No such thing')
  expect(html).toContain('Try again')
})
test('a widget of an extension is kept in the base, and its text shows where the extension is missing', () => {
  const widgets = [{ title: 'Mood', kind: 'text', text: 'Only with the board', extension: 'board' }],
    base = made(people, { edit: 'changeDashboard', dashboard: 'Overview', widgets }),
    dashboard = base.dashboards.d_1
  if (dashboard === undefined) throw new Error('No dashboard')
  const now = new MemoryBase({ base }).view(),
    screen = createElement(DashboardScreen, {
      host: {} as never,
      goTo: nothing,
      act: () => true,
      now,
      dashboard,
      open: nothing,
    })
  const Mood = ({ title, text }: { readonly title: string; readonly text: string }) =>
    createElement('p', null, `${title} drawn from ${text}`)
  expect(show(screen)).toContain('Only with the board')
  expect(show(within([{ id: 'board', name: 'Board', widget: Mood }], screen, [], base))).toContain(
    'Mood drawn from Only with the board',
  )
  const chart = [{ title: 'People', kind: 'number', table: 'People', extension: 'board' }]
  expect(
    isRefusal(request(people, [{ edit: 'changeDashboard', dashboard: 'Overview', widgets: chart }], context, 'owner')),
  ).toBe(true)
})
