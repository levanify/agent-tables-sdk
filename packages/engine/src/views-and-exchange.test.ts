import { Effect } from 'effect'
import { expect, test } from 'vitest'
import { baseFromFile, fileOfBase } from './base-file.ts'
import { cell, textOf } from './cells.ts'
import { idsFrom, type RawEdit, request } from './change.ts'
import { readCsv } from './csv.ts'
import { describeBase } from './describe.ts'
import { readExcel, tablesFromSheets, writeBaseExcel, writeExcel } from './excel.ts'
import { packFile } from './files.ts'
import { columnMade, columnsFor, importInto } from './import.ts'
import { type Base, base as baseShape, emptyBase, fieldsOf, recordsOf, view } from './model.ts'
import { type Outlined, outlineOf } from './outline.ts'
import { planOf, wouldLoop } from './plan.ts'
import { isRefusal, type Refusal } from './refusal.ts'
import { stored } from './schema.ts'
import { attempt, crm, fieldNamed, made, tableNamed, worked } from './testing.ts'
import { unzip, zipped } from './zip.ts'

const writeZip = (files: Parameters<typeof zipped>[0]) => Effect.runPromise(zipped(files))
const readZip = (...given: Parameters<typeof unzip>) => Effect.runPromise(unzip(...given))

function good<Value>(value: Value | Refusal): Value {
  if (isRefusal(value)) throw new Error(value.message)
  return value
}
const said = (value: unknown): string => (isRefusal(value) ? value.message : `not refused: ${JSON.stringify(value)}`)
const shown = (base: Base, table: string): readonly Record<string, string>[] => {
  const at = tableNamed(base, table)
  return recordsOf(at).map((row) =>
    Object.fromEntries(fieldsOf(at).map((field) => [field.name, textOf(base, field, cell(base, at, row, field), at)])),
  )
}
const viewNamed = (base: Base, table: string, name: string) => {
  const found = Object.values(tableNamed(base, table).views).find((one) => one.name === name)
  if (found === undefined) throw new Error(`No view ${name}`)
  return found
}

/** Tasks that wait for each other and stand under each other. */
const project = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_tasks',
    name: 'Tasks',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Starts', kind: 'date' },
      { name: 'Ends', kind: 'date' },
      { name: 'Done', kind: 'number', format: 'percent' },
      { name: 'Owner', kind: 'text' },
    ],
  },
  { edit: 'addField', table: 'Tasks', field: { name: 'Waits for', kind: 'link', table: 'Tasks' } },
  { edit: 'addField', table: 'Tasks', field: { name: 'Part of', kind: 'link', table: 'Tasks' } },
  {
    edit: 'addRecords',
    table: 'Tasks',
    records: [
      { id: 'r_plan', values: { Name: 'Plan', Starts: '2026-01-05', Ends: '2026-01-09', Done: 0.5 } },
      { id: 'r_build', values: { Name: 'Build', Starts: '2026-01-10', Ends: '2026-01-20' } },
      { id: 'r_paint', values: { Name: 'Paint', Starts: '2026-01-10', Ends: '2026-01-12' } },
      { id: 'r_open', values: { Name: 'Open', Starts: '2026-01-21' } },
      { id: 'r_idea', values: { Name: 'Idea' } },
    ],
  },
)
const waits = (id: string, ...on: string[]): RawEdit => ({
  edit: 'setValues',
  table: 'Tasks',
  records: [{ id, values: { 'Waits for': on } }],
})
const partOf = (id: string, of: string): RawEdit => ({
  edit: 'setValues',
  table: 'Tasks',
  records: [{ id, values: { 'Part of': [of] } }],
})
const plan = (base: Base) => {
  const table = tableNamed(base, 'Tasks')
  return planOf(base, table, viewNamed(base, 'Tasks', 'Plan'), recordsOf(table))
}
const gantt: RawEdit = { edit: 'addView', table: 'Tasks', name: 'Plan', kind: 'gantt' }

test('a gantt finds its fields by itself, and an agent can read and change them by name', () => {
  const base = made(project, gantt)
  const about = () => describeBase(base).tables[0]?.views.find(({ name }) => name === 'Plan')
  expect(about()).toMatchObject({ start: 'Starts', end: 'Ends', after: 'Waits for', progress: 'Done' })
  const next = made(base, {
    edit: 'changeView',
    table: 'Tasks',
    view: 'Plan',
    scale: 'quarter',
    workdays: true,
    progress: null,
  })
  const read = describeBase(next).tables[0]?.views.find(({ name }) => name === 'Plan')
  expect(read).toMatchObject({ scale: 'quarter', workdays: true, after: 'Waits for' })
  expect(read).not.toHaveProperty('progress')
})
test('the critical path is what decides the end, and a record without an end is a milestone', () => {
  const base = made(
    project,
    gantt,
    waits('r_build', 'r_plan'),
    waits('r_paint', 'r_plan'),
    waits('r_open', 'r_build', 'r_paint'),
  )
  const { tasks, ties } = plan(base)
  expect(tasks.filter((task) => task.isCritical).map((task) => task.row.id)).toEqual(['r_plan', 'r_build', 'r_open'])
  expect(tasks.filter((task) => task.isMilestone).map((task) => task.row.id)).toEqual(['r_open'])
  expect(tasks.find((task) => task.row.id === 'r_plan')?.done).toBe(0.5)
  expect(ties).toHaveLength(4)
  expect(ties.every((tie) => !tie.isLoop && !tie.isLate)).toBe(true)
  // The idea has no dates, so it is not in the plan.
  expect(tasks.map((task) => task.row.id)).not.toContain('r_idea')
})
test('records that wait for each other are shown as a loop and break nothing', () => {
  const base = made(
    project,
    gantt,
    waits('r_build', 'r_plan', 'r_build'),
    waits('r_plan', 'r_paint'),
    waits('r_paint', 'r_build'),
    waits('r_open', 'r_build'),
  )
  const { tasks, ties } = plan(base)
  expect(tasks).toHaveLength(4)
  expect(ties.filter((tie) => tie.isLoop).map(({ from, to }) => `${from} ${to}`)).toEqual([
    'r_paint r_plan',
    'r_plan r_build',
    'r_build r_build',
    'r_build r_paint',
  ])
  expect(tasks.find((task) => task.row.id === 'r_build')?.isCritical).toBe(true)
  const straight = made(project, waits('r_build', 'r_plan'), waits('r_open', 'r_build')),
    table = tableNamed(straight, 'Tasks'),
    after = fieldNamed(straight, 'Tasks', 'Waits for')
  expect(wouldLoop(straight, table, after, 'r_plan', 'r_open')).toBe(true)
  expect(wouldLoop(straight, table, after, 'r_plan', 'r_plan')).toBe(true)
  expect(wouldLoop(straight, table, after, 'r_open', 'r_paint')).toBe(false)
})
test('a long chain and a long loop are worked out quickly', () => {
  const count = 5_000,
    many = made(project, gantt, {
      edit: 'addRecords',
      table: 'Tasks',
      records: Array.from({ length: count }, (_, at) => ({
        id: `r_n${at}`,
        values: { Name: `N${at}`, Starts: '2026-02-01' },
      })),
    })
  const chained = made(many, {
    edit: 'setValues',
    table: 'Tasks',
    records: Array.from({ length: count - 1 }, (_, at) => ({
      id: `r_n${at + 1}`,
      values: { 'Waits for': [`r_n${at}`] },
    })),
  })
  const start = worked()
  expect(plan(chained).ties.some((tie) => tie.isLoop)).toBe(false)
  expect(plan(made(chained, waits('r_n0', `r_n${count - 1}`))).ties.filter((tie) => tie.isLoop)).toHaveLength(count)
  expect(worked() - start).toBeLessThan(3_000)
})

const names = (branches: readonly Outlined[]): unknown[] =>
  branches.map((one) => (one.under.length === 0 ? one.row.id : [one.row.id, ...names(one.under)]))
const outline = (base: Base, table: string, name: string) => {
  const at = tableNamed(base, table)
  return outlineOf(base, at, viewNamed(base, table, name), recordsOf(at))
}
test('a list puts records under their parent, and loses none of them in a loop', () => {
  const list: RawEdit = { edit: 'addView', table: 'Tasks', name: 'Tree', kind: 'list', parent: 'Part of' }
  const base = made(
    project,
    list,
    partOf('r_build', 'r_plan'),
    partOf('r_paint', 'r_build'),
    partOf('r_open', 'r_plan'),
  )
  expect(names(outline(base, 'Tasks', 'Tree'))).toEqual([['r_plan', ['r_build', 'r_paint'], 'r_open'], 'r_idea'])
  const loop = made(base, partOf('r_plan', 'r_paint'))
  expect(names(outline(loop, 'Tasks', 'Tree'))).toEqual([['r_plan', ['r_build', 'r_paint'], 'r_open'], 'r_idea'])
  // The parent is not in the view, so the child stands by itself.
  const table = tableNamed(base, 'Tasks')
  const some = recordsOf(table).filter((row) => row.id !== 'r_plan')
  expect(names(outlineOf(base, table, viewNamed(base, 'Tasks', 'Tree'), some))).toEqual([
    ['r_build', 'r_paint'],
    'r_open',
    'r_idea',
  ])
})
test('a list stops at the last level and says what is below', () => {
  const deep = made(
    project,
    { edit: 'addView', table: 'Tasks', name: 'Tree', kind: 'list', parent: 'Part of' },
    { edit: 'addRecords', table: 'Tasks', records: [1, 2, 3, 4, 5, 6].map((at) => ({ id: `r_l${at}`, values: {} })) },
    ...[2, 3, 4, 5, 6].map((at) => partOf(`r_l${at}`, `r_l${at - 1}`)),
  )
  let at = outline(deep, 'Tasks', 'Tree').find((one) => one.row.id === 'r_l1')
  while (at?.under[0] !== undefined) at = at.under[0]
  expect(at).toMatchObject({ level: 5, deeper: 1, row: { id: 'r_l5' } })
})
test('a list shows linked records of another table, and back again', () => {
  const back = fieldsOf(tableNamed(crm, 'Companies')).find(({ kind }) => kind === 'link')?.name
  const base = made(crm, { edit: 'addView', table: 'Companies', name: 'Tree', kind: 'list', below: [back, 'Company'] })
  expect(names(outline(base, 'Companies', 'Tree'))).toEqual([
    ['r_acme', ['r_ada', 'r_acme'], ['r_bob', 'r_acme']],
    'r_bolt',
  ])
  expect(describeBase(base).tables[0]?.views.at(-1)).toMatchObject({ below: [back, 'Company'] })
  const other = made(base, { edit: 'changeView', table: 'Companies', view: 'Tree', below: null })
  expect(names(outline(other, 'Companies', 'Tree'))).toEqual(['r_acme', 'r_bolt'])
})
test('settings of a view that cannot work are refused with the reason', () => {
  const no = (parts: object) =>
    said(attempt(project, { edit: 'addView', table: 'Tasks', name: 'X', ...parts } as RawEdit))
  expect(no({ kind: 'gantt', after: 'Name' })).toContain('does not link to Tasks itself')
  expect(no({ kind: 'gantt', progress: 'Owner' })).toContain('is not a number')
  expect(no({ kind: 'grid', scale: 'week' })).toContain('has no scale')
  expect(no({ kind: 'calendar', scale: 'year' })).toContain('month, week, day, list')
  expect(no({ kind: 'grid', total: 'Done' })).toContain('Only a kanban')
  expect(no({ kind: 'list', parent: 'Part of', below: ['Part of'] })).toContain('not both')
  expect(said(attempt(crm, { edit: 'addView', table: 'Companies', name: 'X', kind: 'gantt' }))).toContain(
    'a date field',
  )
})
test('a kanban takes a link for its lanes, and a total', () => {
  const base = made(crm, {
    edit: 'addView',
    table: 'People',
    name: 'By company',
    kind: 'kanban',
    group: 'Company',
    total: 'Deal',
  })
  expect(describeBase(base).tables[1]?.views.at(-1)).toMatchObject({ group: 'Company', total: 'Deal' })
  expect(said(attempt(crm, { edit: 'addView', table: 'People', name: 'X', kind: 'kanban', group: 'Name' }))).toContain(
    'choice, person or link',
  )
})
test('a field that is deleted or changes its kind does not break the views that used it', () => {
  const base = made(project, gantt, { edit: 'addView', table: 'Tasks', name: 'Tree', kind: 'list', parent: 'Part of' })
  const less = made(
    base,
    { edit: 'deleteField', table: 'Tasks', field: 'Waits for' },
    { edit: 'deleteField', table: 'Tasks', field: 'Part of' },
    { edit: 'changeField', table: 'Tasks', field: 'Done', kind: 'text' },
    { edit: 'deleteField', table: 'Tasks', field: 'Ends' },
  )
  expect(plan(less).tasks).toHaveLength(4)
  expect(outline(less, 'Tasks', 'Tree')).toHaveLength(5)
  const renamed = made(
    less,
    { edit: 'changeView', table: 'Tasks', view: 'Plan', name: 'New plan' },
    { edit: 'changeView', table: 'Tasks', view: 'Tree', name: 'New tree' },
  )
  expect(viewNamed(renamed, 'Tasks', 'New plan')).not.toHaveProperty('after')
  expect(viewNamed(renamed, 'Tasks', 'New tree')).not.toHaveProperty('parent')
})
test('a view saved before these settings were there still opens', () => {
  const old = { id: 'v_1', name: 'Old', order: 1, kind: 'timeline', sorts: [], hidden: [], widths: {}, start: 'f_1' }
  expect(stored(view)(old)).toEqual(old)
})

const stock = made(emptyBase, {
  edit: 'addTable',
  id: 't_stock',
  name: 'Stock: 2026/Q1',
  fields: [
    { name: 'Item', kind: 'text' },
    { name: 'Price', kind: 'number', format: 'money' },
    { name: 'Share', kind: 'number', format: 'percent', decimals: 1 },
    { name: 'Bought', kind: 'date' },
    { name: 'Checked', kind: 'date', time: true },
    { name: 'Here', kind: 'checkbox' },
    { name: 'Code', kind: 'text' },
  ],
})
const filled = made(stock, {
  edit: 'addRecords',
  table: 't_stock',
  records: [
    {
      values: {
        Item: '=HYPERLINK("http://x.example","go")',
        Price: 1234.5,
        Share: 0.125,
        Bought: '2026-02-28',
        Checked: '2026-03-01T09:30',
        Here: true,
        Code: '007',
      },
    },
    { values: { Item: 'Ångström & <b>"x"</b>\nline two \u0007 _x0041_ 😀', Bought: '1899-05-01', Code: '008' } },
  ],
})
const bytesOf = (base: Base) => writeBaseExcel(base)
test('an Excel file comes back as it went out, with dates, numbers, checks and odd letters', async () => {
  const [sheet] = good(await readExcel(await bytesOf(filled)))
  expect(sheet?.name).toBe('Stock  2026 Q1')
  expect(sheet?.rows).toEqual([
    ['Item', 'Price', 'Share', 'Bought', 'Checked', 'Here', 'Code'],
    ['=HYPERLINK("http://x.example","go")', 1234.5, 0.125, '2026-02-28', '2026-03-01T09:30', true, '007'],
    ['Ångström & <b>"x"</b>\nline two \u0007 _x0041_ 😀', '', '', '1899-05-01', '', false, '008'],
  ])
  const { edits } = good(tablesFromSheets(emptyBase, sheet === undefined ? [] : [sheet], () => 't_new'))
  const base = made(emptyBase, ...edits)
  expect(fieldsOf(tableNamed(base, 't_new')).map(({ kind }) => kind)).toEqual([
    'text',
    'number',
    'number',
    'date',
    'date',
    'checkbox',
    'text',
  ])
})
test('text never goes into Excel as a formula', async () => {
  const files = good(await readZip(await bytesOf(filled), () => true, 1_000_000)),
    sheet = new TextDecoder().decode(files.get('xl/worksheets/sheet1.xml'))
  expect(sheet).not.toMatch(/<f[ >]/)
  // The mark that keeps it text when somebody edits the cell.
  expect(sheet).toContain('<c r="A2" t="inlineStr" s="1">')
  expect(new TextDecoder().decode(files.get('xl/styles.xml'))).toContain('quotePrefix="1"')
})
test('each table is a sheet with a name of its own, and an empty base still makes a file', async () => {
  const long = 'A very long name for a table of things',
    base = made(
      emptyBase,
      { edit: 'addTable', name: `${long} one` },
      { edit: 'addTable', name: `${long} two` },
      { edit: 'addTable', name: "'History'" },
    )
  const sheets = good(await readExcel(await bytesOf(base)))
  expect(new Set(sheets.map(({ name }) => name.toLowerCase())).size).toBe(3)
  expect(sheets.every(({ name }) => name.length <= 31)).toBe(true)
  expect(good(await readExcel(await bytesOf(emptyBase)))).toHaveLength(1)
  expect(await writeExcel(emptyBase, [])).toEqual(await writeExcel(emptyBase, []))
})

const page = (rows: string) =>
  `<?xml version="1.0"?><x:worksheet xmlns:x="m"><x:sheetData>${rows}</x:sheetData></x:worksheet>`
const workbook = (sheet: string, more: Readonly<Record<string, string>> = {}, properties = '') =>
  writeZip(
    Object.entries({
      'xl/workbook.xml': `<workbook><workbookPr ${properties}/><sheets><sheet name="A &amp; B" sheetId="1" r:id="rId7"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Target="/xl/worksheets/one.xml" Id="rId7" Type="http://x/worksheet"/></Relationships>',
      'xl/worksheets/one.xml': sheet,
      ...more,
    }).map(([name, text]) => ({ name, text })),
  )
test('files of other programs are read: shared text, results of formulas, own date formats and gaps', async () => {
  const bytes = await workbook(
    page(
      `<x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="C1" t="s"><x:v>1</x:v></x:c></x:row>
       <x:row r="9"><x:c r="A9" t="str"><x:f>1&gt;0</x:f><x:v>yes</x:v></x:c><x:c r="B9" t="e"><x:v>#N/A</x:v></x:c><x:c r="C9" s="1"><x:v>46054.5</x:v></x:c><x:c r="ZZ9" s="1"/></x:row>
       <x:row r="10"><x:c t="n"><x:v>0.30000000000000004</x:v></x:c><x:c s="2"><x:v>1</x:v></x:c><x:c s="3"><x:v>0.75</x:v></x:c></x:row>`,
    ),
    {
      'xl/sharedStrings.xml': '<sst><si><t>Na</t><r><t>me</t></r><rPh><t>no</t></rPh></si><si><t>When</t></si></sst>',
      'xl/styles.xml':
        '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-409]d\\-mmm\\-yy h:mm;@"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="14"/><xf numFmtId="20"/></cellXfs></styleSheet>',
    },
  )
  expect(good(await readExcel(bytes))).toEqual([
    {
      name: 'A & B',
      rows: [
        ['Name', '', 'When'],
        ['yes', '', '2026-02-01T12:00'],
        [0.3, '1900-01-01', '18:00'],
      ],
    },
  ])
  const mac = await workbook(
    page('<x:row><x:c s="1"><x:v>0</x:v></x:c></x:row>'),
    {
      'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    },
    'date1904="1"',
  )
  expect(good(await readExcel(mac))[0]?.rows).toEqual([['1904-01-01']])
})
test('files that are damaged, not Excel, or made to fill the memory are refused', async () => {
  const text = (words: string) => new TextEncoder().encode(words)
  expect(said(await readExcel(text('Name,Stage\nAda,Lead')))).toContain('damaged')
  expect(said(await readExcel(new Uint8Array()))).toContain('damaged')
  expect(said(await readExcel(await writeZip([{ name: 'word/document.xml', text: '<a/>' }])))).toContain('not an Excel')
  expect(said(await readExcel(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])))).toContain('old .xls')
  const fine = await bytesOf(filled)
  for (let cut = 10; cut < fine.length; cut += 97) expect(isRefusal(await readExcel(fine.slice(0, cut)))).toBe(true)
  // Any single byte may be wrong. It is read or refused, and never throws.
  for (let at = 0; at < fine.length; at += 13) {
    const wrong = fine.slice()
    wrong[at] = (wrong[at] ?? 0) ^ 0xff
    await readExcel(wrong)
  }
  const bomb = await writeZip([{ name: 'xl/workbook.xml', text: ' '.repeat(5_000_000) }])
  expect(bomb.length).toBeLessThan(10_000)
  expect(said(await readZip(bomb, () => true, 1_000_000))).toContain('too large')
  // The sizes a zip states do not count: here they say that it is empty.
  const lying = bomb.slice(),
    at = lying.length - 22 - 46 - 'xl/workbook.xml'.length
  new DataView(lying.buffer).setUint32(at + 24, 0, true)
  expect(said(await readZip(lying, () => true, 1_000_000))).toContain('too large')
  const shared = await workbook(page(`<x:row>${'<x:c t="s"><x:v>0</x:v></x:c>'.repeat(90)}</x:row>`.repeat(30)), {
    'xl/sharedStrings.xml': `<sst><si><t>${'x'.repeat(90_000)}</t></si></sst>`,
  })
  expect(said(await readExcel(shared))).toContain('too much text')
  expect(said(await readExcel(await workbook(page('<x:row><x:c r="XFD1"><x:v>1</x:v></x:c></x:row>'))))).toContain(
    '100 columns',
  )
  expect(
    said(await readExcel(await workbook(page('<x:row><x:c><x:v>1</x:v></x:c></x:row>'.repeat(50_002))))),
  ).toContain('50000 rows')
})

const brought = (base: Base, text: string, match?: string) => {
  const rows = readCsv(text)
  return good(importInto(base, 'People', rows, columnsFor(tableNamed(base, 'People'), rows[0] ?? []), match))
}
test('a file goes into a table that is there, and the preview says what will not fit', () => {
  const text = 'Name\tStage\tDeal\tCompany\tNot here\nDee\tNew stage\t5\tBolt, Acme\tx\nEli\tLead\tmuch\tNobody\ty'
  const { edits, added, changed, problems } = brought(crm, text)
  expect({ added, changed }).toEqual({ added: 2, changed: 0 })
  expect(problems.map(({ line, field }) => `${line} ${field}`)).toEqual(['3 Deal', '3 Company'])
  const next = made(crm, ...edits)
  expect(shown(next, 'People').slice(3)).toMatchObject([
    { Name: 'Dee', Stage: 'New stage', Deal: '$5.00', Company: 'Bolt, Acme' },
    { Name: 'Eli', Stage: 'Lead', Deal: '', Company: '' },
  ])
})
test('records that match are changed, and blanks in the file leave what is there', () => {
  const text = 'name,Stage,Deal\n ADA ,Customer,\nBob,Customer,1200.20\nCy,,3\nDee,Lead,1\nDee,Lost,\n'
  const { edits, added, changed, same } = brought(crm, text, 'Name')
  expect({ added, changed, same }).toEqual({ added: 1, changed: 2, same: 1 })
  expect(shown(made(crm, ...edits), 'People')).toMatchObject([
    { Stage: 'Customer', Deal: '$100.10' },
    { Name: 'Bob', Tags: 'VIP, Press' },
    { Name: 'Cy', Deal: '$3.00' },
    { Name: 'Dee', Stage: 'Lost', Deal: '$1.00' },
  ])
  const twice = made(crm, { edit: 'addRecords', table: 'People', records: [{ values: { Name: 'Ada' } }] })
  const unsure = brought(twice, 'Name,Deal\nAda,9', 'Name')
  expect(unsure).toMatchObject({ added: 0, changed: 0, problems: [{ line: 2 }] })
  expect(said(importInto(crm, 'People', readCsv('Deal\n1'), [{ field: 'Deal' }], 'Name'))).toContain('has to go to it')
})
test('a cell with nothing but a space in it leaves what is there, and is no problem', () => {
  const { edits, problems } = brought(crm, 'Name,Stage,Deal,Next call\nAda, ,\t, \nBob,Lost,5,', 'Name')
  expect(problems).toEqual([])
  expect(shown(made(crm, ...edits), 'People')).toMatchObject([
    { Name: 'Ada', Stage: 'Lead', Deal: '$100.10' },
    { Name: 'Bob', Stage: 'Lost', Deal: '$5.00' },
    { Name: 'Cy' },
  ])
})
test('a column can become a new field', () => {
  const rows = readCsv('Name,Name,Size\nAda,A,12\nBob,B,7'),
    people = tableNamed(crm, 'People')
  const { edits } = good(
    importInto(
      crm,
      'People',
      rows,
      [{ field: 'Name' }, columnMade(people, rows, 1, false), columnMade(people, rows, 2, false)],
      'Name',
    ),
  )
  const next = made(crm, ...edits)
  expect(shown(next, 'People').slice(0, 2)).toMatchObject([
    { 'Name 2': 'A', Size: '12' },
    { 'Name 2': 'B', Size: '7' },
  ])
  expect(fieldNamed(next, 'People', 'Size').kind).toBe('number')
})

const full = made(
  crm,
  { edit: 'addField', table: 'People', field: { name: 'Site', kind: 'url' } },
  { edit: 'addField', table: 'People', field: { name: 'Made by', kind: 'madeBy' } },
  { edit: 'addField', table: 'People', field: { name: 'Secret note', kind: 'text' } },
  {
    edit: 'setValues',
    table: 'People',
    records: [{ id: 'r_ada', values: { Site: 'https://ada.example', 'Secret note': 'hush hush' } }],
  },
  { edit: 'deleteField', table: 'People', field: 'Secret note' },
  { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Between us' },
  { edit: 'addForm', table: 'People', name: 'Ask', open: true, questions: [{ field: 'Name', required: true }] },
  {
    edit: 'addView',
    table: 'People',
    name: 'Hers',
    kind: 'grid',
    filter: { rules: [{ field: 'Made by', test: 'is', value: 'Ann' }] },
  },
  { edit: 'addDashboard', name: 'Board', widgets: [{ title: 'All', kind: 'number', table: 'People' }] },
  {
    edit: 'addWorkflow',
    table: 'People',
    name: 'Tell',
    steps: [{ kind: 'send', url: 'https://hooks.example/services/T0/token?key=abc' }],
  },
)
const written = (base: Base) => JSON.parse(JSON.stringify(fileOfBase('Sales', base)))
test('a base goes out as JSON without people or secrets, and comes back whole', () => {
  const text = JSON.stringify(fileOfBase('Sales', full))
  for (const secret of ['Ann', 'u_ann', 'Between us', 'hush', 'token', 'abc']) expect(text).not.toContain(secret)
  const { title, base } = good(baseFromFile(JSON.parse(text), 'Ben'))
  expect(title).toBe('Sales')
  expect(stored(baseShape)(base)).toEqual(base)
  const without = (rows: readonly Record<string, string>[]) => rows.map(({ 'Made by': _, ...rest }) => rest)
  expect(without(shown(base, 'People'))).toEqual(without(shown(full, 'People')))
  expect(shown(base, 'People')[0]?.['Made by']).toBe('Ben')
  expect(describeBase(base)).toMatchObject({
    forms: [{ open: false }],
    workflows: [{ on: false, steps: [{ url: 'https://hooks.example/' }] }],
  })
  // It is a base like any other.
  made(base, { edit: 'setValues', table: 'People', records: [{ id: 'r_bob', values: { Company: 'Bolt' } }] })
})
test('people, files, keys and templates are left out of a base file, wherever they are', () => {
  const file = packFile({ id: 'x_secretfile', name: 'plan.pdf', size: 10, type: 'application/pdf' })
  const base = made(
    { ...full, people: { u_ann: { id: 'u_ann', name: 'Ann' } } },
    { edit: 'addField', table: 'People', field: { name: 'Owner', kind: 'person', default: 'me' } },
    { edit: 'addField', table: 'People', field: { name: 'Papers', kind: 'files' } },
    { edit: 'addField', table: 'People', field: { name: 'Changed by', kind: 'changedBy' } },
    { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Owner: 'Ann', Papers: [file] } }] },
    {
      edit: 'changeView',
      table: 'People',
      view: 'All records',
      filter: {
        match: 'all',
        rules: [],
        groups: [{ match: 'any', rules: [{ field: 'Owner', test: 'is', value: 'Ann' }] }],
      },
      colorBy: {
        conditions: [{ color: 'red', filter: { match: 'all', rules: [{ field: 'Owner', test: 'is', value: 'Ann' }] } }],
      },
    },
    { edit: 'addTemplate', table: 'People', name: 'Mine', values: { Name: 'New', Owner: 'Ann' } },
    {
      edit: 'addWorkflow',
      table: 'People',
      name: 'Nested',
      steps: [
        {
          kind: 'if',
          filter: { match: 'all', rules: [{ field: 'Owner', test: 'is', value: 'Ann' }] },
          yes: [
            { kind: 'set', values: { Owner: 'Ann' } },
            {
              kind: 'send',
              url: 'https://hooks.example/key-one',
              headers: { 'X-Team': 'key-two' },
              body: '{"k":"key-three"}',
            },
          ],
          no: [],
        },
      ],
    },
  )
  const text = JSON.stringify(fileOfBase('Sales', base))
  for (const secret of ['Ann', 'u_ann', 'x_secretfile', 'plan.pdf', 'key-one', 'key-two', 'key-three'])
    expect(text).not.toContain(secret)
  const back = good(baseFromFile(JSON.parse(text), 'Ben')).base
  expect(Object.values(back.tables.t_people?.templates ?? {})[0]?.name).toBe('Mine')
  expect(shown(back, 'People')).toHaveLength(shown(base, 'People').length)
})
test('a kanban has a lane for each person', () => {
  const base = made(
    { ...crm, people: { u_ann: { id: 'u_ann', name: 'Ann' } } },
    { edit: 'addField', table: 'People', field: { name: 'Owner', kind: 'person' } },
    { edit: 'addView', table: 'People', name: 'By owner', kind: 'kanban', group: 'Owner' },
  )
  expect(describeBase(base).tables[1]?.views.at(-1)).toMatchObject({ group: 'Owner' })
})
test('a file with something wrong or harmful in it is refused', () => {
  const no = (change: (file: ReturnType<typeof written>) => void) => {
    const file = written(full)
    change(file)
    return said(baseFromFile(file, 'Ben'))
  }
  const site = fieldNamed(full, 'People', 'Site').id,
    link = fieldNamed(full, 'People', 'Company').id
  expect(said(baseFromFile('hello', 'Ben'))).toContain('not a base')
  expect(no((file) => (file.version = 2))).toContain('version')
  expect(no((file) => (file.base.tables.t_people.fields[site].kind = 'magic'))).toContain('not a base')
  expect(no((file) => (file.base.tables.t_people.records.r_ada.values[site] = 'javascript:alert(1)'))).toContain(
    'https',
  )
  expect(no((file) => (file.base.tables.t_people.records.r_ada.id = 'r_eve'))).toContain('r_ada')
  expect(no((file) => (file.base.tables.t_people.fields[link].table = 't_people'))).toContain('no other end')
  expect(no((file) => delete file.base.tables.t_people)).toContain('no other end')
  expect(no((file) => (file.base.tables.t_people.views = {}))).toContain('no views')
  // Links to records that are gone are left out, as a base does itself.
  const file = written(full)
  file.base.tables.t_people.records.r_ada.values[link] = ['r_gone', 'r_bolt']
  const { base } = good(baseFromFile(file, 'Ben'))
  expect(shown(base, 'People')[0]).toMatchObject({ Company: 'Bolt' })
})

test('a personal view is changed only by its owner, and a table keeps one for everyone', () => {
  const base = made(crm, { edit: 'addView', table: 'People', name: 'Mine', personal: true })
  expect(viewNamed(base, 'People', 'Mine').owner).toBe('u_ann')
  const as = (by: string, isOwner: boolean, edit: RawEdit) =>
    request(base, [edit], { id: idsFrom('x'), now: '', by, byName: by, isOwner }, 'editor')
  const rename = { edit: 'changeView', table: 'People', view: 'Mine', name: 'Other' }
  expect(said(as('u_ben', false, rename))).toContain('personal view')
  expect(said(as('u_ben', false, { edit: 'deleteView', table: 'People', view: 'Mine' }))).toContain('personal view')
  expect(isRefusal(as('u_ann', false, rename))).toBe(false)
  const copied = as('u_ben', false, { edit: 'duplicateView', table: 'People', view: 'Mine', name: 'Bens' })
  if (isRefusal(copied)) throw new Error(copied.message)
  expect(viewNamed(copied.base, 'People', 'Bens').owner).toBe('u_ben')
  expect(said(attempt(base, { edit: 'deleteView', table: 'People', view: 'All records' }))).toContain('everyone')
  expect(said(attempt(base, { edit: 'changeView', table: 'People', view: 'All records', personal: true }))).toContain(
    'everyone',
  )
  const shared = made(base, { edit: 'changeView', table: 'People', view: 'Mine', personal: false })
  expect(viewNamed(shared, 'People', 'Mine')).not.toHaveProperty('owner')
  expect(JSON.stringify(fileOfBase('Sales', base))).not.toContain('Mine')
})
test('an import leaves out what has to be unique and is there already, and brings the rest', () => {
  const base = made(
    crm,
    { edit: 'addField', table: 'People', field: { name: 'Mail', kind: 'email', unique: true } },
    { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Mail: 'ada@x.org' } }] },
  )
  const table = tableNamed(base, 'People'),
    rows = readCsv('Name,Mail\nAda,ada@x.org\nDee,ADA@x.org\nEve,eve@x.org\nFay,eve@x.org\n'),
    plan = good(importInto(base, 'People', rows, columnsFor(table, rows[0] ?? []), 'Name'))
  expect(plan.problems.map(({ line, field }) => [line, field])).toEqual([
    [3, 'Mail'],
    [5, 'Mail'],
  ])
  const after = made(base, ...plan.edits)
  expect(shown(after, 'People').map(({ Name, Mail }) => `${Name} ${Mail}`)).toEqual(
    expect.arrayContaining(['Ada ada@x.org', 'Dee ', 'Eve eve@x.org', 'Fay ']),
  )
})
