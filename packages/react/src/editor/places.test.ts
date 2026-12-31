import { readFileSync } from 'node:fs'
import {
  emptyBase,
  type Field,
  fieldsOf,
  type Ink,
  inkOf,
  isRefusal,
  mostDots,
  type RawEdit,
  recordsOf,
  type Table,
} from '@agent-tables/engine'
import { describe, expect, test } from 'vitest'
import { worked } from '../../../engine/src/base.testing.ts'
import { inkFrom, inkPath } from '../cells/ink.ts'
import { readAs } from '../cells/scan.tsx'
import { MemoryBase } from '../memory-base.ts'
import { matchOf } from './dialogs/match-parts.tsx'
import { testsFor, withTest } from './fields.ts'
import { pasteEdits } from './views/clipboard.ts'
import {
  clusters,
  fitted,
  flat,
  isOnePlace,
  type Look,
  moved,
  onEarth,
  placeAt,
  tileAddress,
  tilesIn,
  worldSize,
  zoomed,
} from './views/mercator.ts'
import { packLines, readLines } from './views/world.ts'

const singapore = { latitude: 1.3521, longitude: 103.8198 },
  size = { width: 800, height: 600 }
/** Where a place shows, in pixels from the middle. */
const spot = (look: Look, { x, y }: { x: number; y: number }) => ({
  right: (x - look.x) * worldSize(look.zoom),
  down: (y - look.y) * worldSize(look.zoom),
})

describe('the map', () => {
  test.each([[singapore], [{ latitude: -54.8, longitude: -68.3 }], [{ latitude: 78.2, longitude: 15.6 }]])(
    'a place goes to the map and back: %o',
    (point) => {
      const back = onEarth(flat(point))
      expect(back.latitude).toBeCloseTo(point.latitude, 8)
      expect(back.longitude).toBeCloseTo(point.longitude, 8)
    },
  )
  test('the pole, which has no place on such a map, stays on its edge', () => {
    expect(flat({ latitude: 90, longitude: 0 }).y).toBeCloseTo(0, 6)
    expect(flat({ latitude: -90, longitude: 0 }).y).toBeCloseTo(1, 6)
  })
  test('zooming keeps what is under the pointer there', () => {
    const look = { ...flat(singapore), zoom: 6 },
      under = placeAt(look, 120, -80),
      after = spot(zoomed(look, 8.5, 120, -80), under)
    expect(after.right).toBeCloseTo(120, 5)
    expect(after.down).toBeCloseTo(-80, 5)
  })
  test('nobody can move or zoom off the world', () => {
    const far = moved({ x: 0.5, y: 0.5, zoom: 3 }, 1e9, -1e9)
    expect([far.x, far.y]).toEqual([1, 0])
    expect(zoomed(far, 99).zoom).toBe(18)
    expect(zoomed(far, -4).zoom).toBe(0)
  })
  test('showing all has every pin on the screen', () => {
    const places = [
        flat(singapore),
        flat({ latitude: 40.7, longitude: -74 }),
        flat({ latitude: -33.9, longitude: 151.2 }),
      ],
      look = fitted(places, size)
    for (const place of places) {
      const { right, down } = spot(look, place)
      expect(Math.abs(right)).toBeLessThan(size.width / 2)
      expect(Math.abs(down)).toBeLessThan(size.height / 2)
    }
    expect(fitted([flat(singapore)], size).zoom).toBe(12)
    expect(fitted([], size).zoom).toBeGreaterThan(0)
  })
  test('pins close together are one group, which comes apart closer in', () => {
    const near = [
      { id: 'a', ...flat(singapore) },
      { id: 'b', ...flat({ ...singapore, longitude: 103.85 }) },
      { id: 'c', ...flat({ latitude: 48.8, longitude: 2.3 }) },
    ]
    expect(clusters(near, 3).map(({ pins }) => pins.map(({ id }) => id))).toEqual([['a', 'b'], ['c']])
    expect(clusters(near, 14)).toHaveLength(3)
  })
  test('only records at the very same place never come apart', () => {
    const [same] = clusters(
        ['a', 'b'].map((id) => ({ id, ...flat(singapore) })),
        5,
      ),
      [close] = clusters(
        [103.8198, 103.822].map((longitude) => ({ id: String(longitude), ...flat({ ...singapore, longitude }) })),
        5,
      )
    expect(same === undefined ? false : isOnePlace(same)).toBe(true)
    expect(close === undefined ? true : isOnePlace(close)).toBe(false)
  })
  test('5,000 pins are grouped in a moment, and few enough groups are left to draw', () => {
    let seed = 7
    const next = () => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed / 2_147_483_647
    }
    const pins = Array.from({ length: 5_000 }, (_, at) => ({ id: String(at), x: next(), y: next() })),
      look = fitted(pins, size),
      from = worked(),
      found = clusters(pins, look.zoom),
      took = worked() - from
    expect(found.reduce((total, { pins }) => total + pins.length, 0)).toBe(5_000)
    expect(found.length).toBeLessThan(600)
    expect(took).toBeLessThan(200)
  })
  test('tiles cover the whole screen, and none is asked for that does not exist', () => {
    const look = { ...flat(singapore), zoom: 4.4 },
      tiles = tilesIn(look, size),
      [first] = tiles
    expect(tiles.length).toBeLessThan(30)
    expect(tiles.every(({ z, x, y }) => z === 4 && x >= 0 && x < 16 && y >= 0 && y < 16)).toBe(true)
    if (first === undefined) throw new Error('No tile')
    expect(first.x * first.size - look.x * worldSize(look.zoom)).toBeLessThanOrEqual(-size.width / 2)
    expect(tileAddress('https://tile.example.com/{z}/{x}/{y}.png', first)).toBe(
      `https://tile.example.com/4/${first.x}/${first.y}.png`,
    )
    expect(tilesIn({ x: 0, y: 0, zoom: 0 }, size)).toHaveLength(1)
  })
})

describe('the land that comes with the app', () => {
  test('lines are the same after they were packed', () => {
    const lines = [
      [
        [-180, 85.05],
        [179.99, -90],
        [0, 0],
      ],
      [
        [103.6, 1.2],
        [104.1, 1.5],
      ],
    ] as const
    expect(readLines(packLines(lines, 100))).toEqual(lines)
  })
  test('it is small, and has the places that it should', async () => {
    expect(readFileSync(new URL('./views/world.data.ts', import.meta.url)).length).toBeLessThan(150_000)
    const { land, borders } = await import('./views/world.data.ts'),
      rings = readLines(land)
    const isLand = (x: number, y: number) =>
      rings.reduce((inside, ring) => {
        let crossings = 0
        for (const [at, [ax, ay]] of ring.entries()) {
          const [bx, by] = ring[(at + 1) % ring.length] ?? [0, 0]
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) crossings++
        }
        return inside + crossings
      }, 0) %
        2 ===
      1
    expect(isLand(103.8, 1.36), 'Singapore').toBe(true)
    expect(isLand(2.3, 46.5), 'France').toBe(true)
    expect(isLand(-98, 39), 'United States').toBe(true)
    expect(isLand(-30, 30), 'the Atlantic').toBe(false)
    expect(isLand(51, 42), 'the Caspian Sea').toBe(false)
    expect(readLines(borders).length).toBeGreaterThan(200)
    for (const [x, y] of [...rings, ...readLines(borders)].flat())
      expect(Math.abs(x) <= 180 && Math.abs(y) <= 90).toBe(true)
  })
})

describe('signing', () => {
  const wave = (dots: number): Ink[number] =>
    Array.from({ length: dots }, (_, at) => [(at / dots) * 600, 100 + 80 * Math.sin(at / 9)])
  test('a straight line needs two dots', () => {
    const line = Array.from({ length: 50 }, (_, at) => [at * 10, at * 2] as const)
    expect(inkOf(inkFrom([line]))).toEqual([
      [
        [0, 0],
        [490, 98],
      ],
    ])
  })
  test('a dot, as over an i, stays', () => {
    expect(inkOf(inkFrom([[[10, 20]]]))).toEqual([[[10, 20]]])
    expect(inkPath([[[10, 20]]])).toBe('M10 20L10 20')
  })
  test('a very long signature is kept with fewer dots, and still has its shape', () => {
    const kept = inkOf(inkFrom([wave(9_000), wave(9_000)])) ?? []
    expect(kept).toHaveLength(2)
    expect(kept.flat().length).toBeLessThanOrEqual(mostDots)
    expect(Math.max(...kept.flat().map(([, y]) => y))).toBeGreaterThan(170)
  })
  test('more than can be kept is said, and not cut off', () => {
    expect(inkFrom(Array.from({ length: mostDots + 1 }, () => [[1, 1]]))).toBeUndefined()
  })
})

test('a UPC-A code that was read as an EAN-13 loses its first 0', () => {
  expect(readAs('upca', '0036000291452')).toBe('036000291452')
  expect(readAs('upca', '036000291452')).toBe('036000291452')
  expect(readAs('ean13', '0036000291452')).toBe('0036000291452')
})

const host = new MemoryBase({ base: emptyBase })
const edit = (...edits: readonly RawEdit[]) => {
  const done = host.edit(edits)
  if (isRefusal(done)) throw new Error(done.message)
}
edit(
  {
    edit: 'addTable',
    id: 't_prices',
    name: 'Prices',
    fields: ['Code', 'Land', 'Price'].map((name) => ({ name, kind: 'text' })),
  },
  {
    edit: 'addTable',
    id: 't_sales',
    name: 'Sales',
    fields: [
      { name: 'Code', kind: 'text' },
      { name: 'Where', kind: 'location' },
      { name: 'Signed', kind: 'signature' },
      { name: 'Each', kind: 'match', table: 'Prices', pairs: [{ here: 'Code', there: 'Code' }], field: 'Price' },
      {
        name: 'Any',
        kind: 'match',
        table: 'Prices',
        pairs: [{ here: 'Code', there: 'Code' }],
        field: 'Price',
        how: 'any',
      },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Sales',
    records: [
      { id: 'r_1', values: { Code: 'A', Signed: { typed: 'Ann Lee' } } },
      { id: 'r_2', values: {} },
    ],
  },
)
const sales = (): Table => host.view().base.tables.t_sales as Table
const named = (name: string): Field => fieldsOf(sales()).find((field) => field.name === name) as Field

describe('the settings', () => {
  test('a rule about a location gets a distance when it needs one', () => {
    const where = named('Where')
    expect(testsFor(where)).toContain('near')
    expect(withTest(where, { field: where.id, test: 'is', value: '1.3, 103.8' }, 'near')).toEqual({
      field: where.id,
      test: 'near',
      value: '1.3, 103.8',
      to: 10,
    })
    expect(
      withTest(where, { field: where.id, test: 'near', value: '1.3, 103.8', to: 5 }, 'contains'),
    ).not.toHaveProperty('to')
    expect(withTest(where, { field: where.id, test: 'near', value: '1.3, 103.8', to: 5 }, 'hasPoint')).toEqual({
      field: where.id,
      test: 'hasPoint',
    })
  })
  test('rules fit what a field with values from another table shows', () => {
    expect(testsFor(named('Each'))).toContain('contains')
    expect(testsFor(named('Any'))).toEqual(['is', 'empty', 'filled'])
    expect(testsFor(named('Signed'))).toEqual(['filled', 'empty'])
  })
  test('the dialog opens with what was set, and leaves out a field that is gone', () => {
    const { base } = host.view(),
      code = named('Code').id
    expect(matchOf(base, sales(), named('Any'))).toMatchObject({
      table: 't_prices',
      how: 'any',
      pairs: [{ here: code }],
    })
    const { [code]: _gone, ...fields } = sales().fields
    expect(matchOf(base, { ...sales(), fields }, named('Any')).pairs[0]?.here).toBe('')
    expect(matchOf(base, sales(), undefined)).toEqual({ table: 't_prices', pairs: [{ here: '', there: '' }], how: '' })
  })
})
test('pasting cannot sign, and a blank takes a signature away', () => {
  const paste = (text: string, ...names: readonly string[]) =>
    pasteEdits(sales(), text, recordsOf(sales()), names.map(named), { rows: 1, fields: 1 }, {}, () => true)
  expect(paste('Signed', 'Signed')).toEqual([])
  expect(paste('B\t', 'Code', 'Signed')).toMatchObject([
    { edit: 'setValues', records: [{ id: 'r_1', values: { [named('Code').id]: 'B', [named('Signed').id]: '' } }] },
  ])
})
