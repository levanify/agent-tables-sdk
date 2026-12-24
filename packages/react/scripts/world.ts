// Turns the 1:50 million countries of Natural Earth, which are in the public domain, into the small file that a map
// without tiles draws. Run it with "pnpm world" after an update of world-atlas.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { packLines } from '../src/editor/views/world.ts'

type Place = readonly [longitude: number, latitude: number]
interface Topology {
  readonly arcs: readonly (readonly (readonly [number, number])[])[]
  readonly transform: { readonly scale: Place; readonly translate: Place }
  readonly objects: Readonly<
    Record<'land' | 'countries', { readonly geometries: readonly { readonly arcs: Nested }[] }>
  >
}
type Nested = readonly (number | Nested)[]

/** In degrees. Together they keep the file under 150 kB. */
const closest = 0.02,
  digits = 100
const world = JSON.parse(
  readFileSync(createRequire(import.meta.url).resolve('world-atlas/countries-50m.json'), 'utf8'),
) as Topology

function away([x, y]: Place, [fromX, fromY]: Place, [toX, toY]: Place): number {
  const across = toX - fromX,
    down = toY - fromY,
    long = across ** 2 + down ** 2,
    part = long === 0 ? 0 : Math.max(0, Math.min(1, ((x - fromX) * across + (y - fromY) * down) / long))
  return Math.hypot(x - fromX - part * across, y - fromY - part * down)
}
function simpler(line: readonly Place[], least: number): readonly Place[] {
  const first = line[0],
    last = line.at(-1)
  if (first === undefined || last === undefined || line.length < 3) return line
  let far = least,
    at = 0
  for (const [index, place] of line.entries()) {
    const off = away(place, first, last)
    if (off > far) [far, at] = [off, index]
  }
  return at === 0
    ? [first, last]
    : [...simpler(line.slice(0, at + 1), least), ...simpler(line.slice(at), least).slice(1)]
}
const arcs = world.arcs.map((arc) => {
  const { scale, translate } = world.transform
  let x = 0,
    y = 0
  const line = arc.map(([across, down]): Place => {
    x += across
    y += down
    return [x * scale[0] + translate[0], y * scale[1] + translate[1]]
  })
  // An island that would shrink to a line stays as it is.
  const thin = simpler(line, closest)
  return thin.length < 4 && line.length > 3 && String(line[0]) === String(line.at(-1)) ? line : thin
})
const arcOf = (index: number): readonly Place[] => (index < 0 ? (arcs[~index] ?? []).toReversed() : (arcs[index] ?? []))
const rings = (nested: Nested): readonly (readonly number[])[] =>
  typeof nested[0] === 'number' ? [nested as readonly number[]] : (nested as readonly Nested[]).flatMap(rings)

const land = world.objects.land.geometries.flatMap(({ arcs }) => rings(arcs)),
  coast = new Set(land.flat().map((index) => (index < 0 ? ~index : index))),
  inside = new Set(
    world.objects.countries.geometries
      .flatMap(({ arcs }) => rings(arcs))
      .flat()
      .map((index) => (index < 0 ? ~index : index))
      .filter((index) => !coast.has(index)),
  )
const file = fileURLToPath(new URL('../src/editor/views/world.data.ts', import.meta.url)),
  text = `/** Made by scripts/world.ts from Natural Earth, which is in the public domain. */
export const land =
  '${packLines(
    land.map((ring) => ring.flatMap((index) => arcOf(index))),
    digits,
  )}'
export const borders =
  '${packLines(
    [...inside].map((index) => arcOf(index)),
    digits,
  )}'
`
writeFileSync(file, text)
console.info(`${file}: ${(text.length / 1_000).toFixed(1)} kB`)
