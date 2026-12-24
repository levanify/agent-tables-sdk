import {
  type Base,
  cell,
  emptyBase,
  type Field,
  fieldsOf,
  idsFrom,
  isRefusal,
  openForm,
  type RawEdit,
  recordsOf,
  request,
  type Table,
  type View,
} from '@agent-tables/engine'
import { FormPage } from '@agent-tables/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { Scanner, ScanPress } from '../../../packages/react/src/cells/scan.tsx'
import { CellShow } from '../../../packages/react/src/cells/show.tsx'
import { SignaturePad } from '../../../packages/react/src/cells/signature.tsx'
import { MapView } from '../../../packages/react/src/editor/views/map.tsx'
import { MemoryBase } from '../../../packages/react/src/memory-base.ts'

const context = { id: idsFrom('places'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
function made(...edits: readonly RawEdit[]): Base {
  const done = request(emptyBase, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const base = made(
  {
    edit: 'addTable',
    id: 't_shops',
    name: 'Shops',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Where', kind: 'location' },
      { name: 'State', kind: 'choice', options: [{ name: 'Open', color: 'green' }, { name: 'Shut' }] },
      { name: 'Signed', kind: 'signature' },
      { name: 'Code', kind: 'barcode', code: 'qr' },
    ],
  },
  {
    edit: 'addForm',
    id: 'm_1',
    table: 'Shops',
    name: 'Sign',
    open: true,
    questions: [{ field: 'Where' }, { field: 'Signed' }, { field: 'Code' }],
  },
  { edit: 'addView', id: 'v_map', table: 'Shops', name: 'Map', kind: 'map' },
  { edit: 'changeView', table: 'Shops', view: 'Map', colorBy: { field: 'State' } },
  {
    edit: 'addRecords',
    table: 'Shops',
    records: [
      { id: 'r_1', values: { Name: 'Marina', Where: 'Bay (1.28, 103.86)', State: 'Open', Signed: { typed: 'Ann' } } },
      { id: 'r_2', values: { Name: 'Paris', Where: '48.85, 2.35', Signed: 'ink:0a0a1010.2020' } },
      { id: 'r_3', values: { Name: 'Tower', Where: '48.85, 2.35' } },
      { id: 'r_4', values: { Name: 'Somewhere', Where: 'An address' } },
    ],
  },
)
const shops = base.tables.t_shops as Table,
  named = (name: string) => fieldsOf(shops).find((field) => field.name === name) as Field,
  nothing = () => undefined
const show = (element: ReactNode) => renderToStaticMarkup(element)
const map = (
  mayEdit: boolean,
  table = shops,
  host: MemoryBase & { maps?: { tiles: string; credit?: string } } = new MemoryBase({ base }),
) =>
  show(
    createElement(MapView, {
      host,
      act: () => true,
      base,
      table,
      view: table.views.v_map as View,
      rows: recordsOf(table),
      mayEdit,
      mayArrange: mayEdit,
      open: nothing,
      look: {},
      setLook: nothing,
    }),
  )

test('a map shows pins in the colors of the view, one for all records at a place, and a list of the rest', () => {
  const shown = map(true)
  expect(shown).toContain('aria-label="Map with 3 records"')
  expect(shown).toMatch(/data-pin="r_1" data-color="green"/)
  expect(shown).toContain('aria-label="2 records close together"')
  expect(shown).toContain('1 record without a point')
  expect(shown).toContain('Somewhere')
  expect(shown).toContain('Add in the middle')
  expect(shown).toContain('Natural Earth')
  expect(shown).not.toContain('<img')
})
test('who may only look is offered nothing that writes', () => {
  expect(map(false)).not.toContain('Add in the middle')
  expect(map(false)).not.toContain('moves this pin')
})
test('with an address of tiles it shows those, and who made them', () => {
  const host = Object.assign(new MemoryBase({ base }), {
    maps: { tiles: 'https://tile.example.com/{z}/{x}/{y}.png', credit: 'Example Maps' },
  })
  const shown = map(true, shops, host)
  expect(shown).toMatch(/src="https:\/\/tile\.example\.com\/\d+\/\d+\/\d+\.png"/)
  expect(shown).toContain('Example Maps')
  expect(shown).not.toContain('<canvas')
})
test('a map without a location field says what it needs', () => {
  const { [named('Where').id]: _gone, ...fields } = shops.fields
  expect(map(true, { ...shops, fields })).toContain('Add a location field')
  expect(map(false, { ...shops, fields })).not.toContain('<button')
})

const cellOf = (record: string, field: Field): string => {
  const row = shops.records[record]
  if (row === undefined) throw new Error('No record')
  return show(createElement(CellShow, { base, table: shops, field, value: cell(base, shops, row, field) }))
}
test('signatures show as they were made', () => {
  expect(cellOf('r_1', named('Signed'))).toContain('>Ann</span>')
  expect(cellOf('r_2', named('Signed'))).toMatch(/<svg[^>]*aria-label="Signed"><path d="M10 10L36 36M72 72L72 72"/)
  expect(cellOf('r_3', named('Signed'))).toBe('')
})
test('a signature can be typed by who cannot draw', () => {
  const pad = show(createElement(SignaturePad, { value: undefined, label: 'Signed', save: nothing }))
  expect(pad).toContain('aria-label="Signed: type your name instead of drawing"')
})
test('scanning is offered at a barcode, and says plainly where it does not work', () => {
  const field = named('Code')
  if (field.kind !== 'barcode') throw new Error('No barcode')
  expect(show(createElement(ScanPress, { field, found: nothing }))).toContain('aria-label="Scan Code"')
  const scanner = show(createElement(Scanner, { field, found: nothing, close: nothing }))
  expect(scanner).toContain('This browser cannot read barcodes')
  expect(scanner).not.toContain('<video')
})
test('a form asks where somebody is, takes a signature and offers to scan', () => {
  const open = openForm(base, 'm_1')
  if (isRefusal(open)) throw new Error(open.message)
  const form = show(createElement(FormPage, { open, address: '', send: async () => undefined }))
  expect(form).toContain('Address (1.3521, 103.8198)')
  expect(form).toContain('Or type your name')
  expect(form).toContain('aria-label="Scan Code"')
  expect(form.match(/<form/g)).toHaveLength(1)
})
