import type { MapPoint } from '@agent-tables/engine'

/** A place on the square that Web Mercator makes of the world: 0 to 1 from west to east and from north to south. */
export interface Flat {
  readonly x: number
  readonly y: number
}
/** What a map shows: the place in the middle, and how far in it is. Each step of zoom is twice as large. */
export interface Look extends Flat {
  readonly zoom: number
}
export interface Size {
  readonly width: number
  readonly height: number
}
export const nearest = 18
const tile = 256,
  /** Further north or south there is no end to it. */
  edge = 85.051128
const within = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value))
/** How many pixels the whole world is wide. */
export const worldSize = (zoom: number): number => tile * 2 ** zoom

export function flat({ latitude, longitude }: MapPoint): Flat {
  const north = (within(latitude, -edge, edge) * Math.PI) / 180
  return { x: (longitude + 180) / 360, y: (1 - Math.log(Math.tan(north) + 1 / Math.cos(north)) / Math.PI) / 2 }
}
export const onEarth = ({ x, y }: Flat): MapPoint => ({
  latitude: (Math.atan(Math.sinh(Math.PI * (1 - 2 * within(y, 0, 1)))) * 180) / Math.PI,
  longitude: within(x, 0, 1) * 360 - 180,
})
/** Keeps the middle on the world. */
export const steady = ({ x, y, zoom }: Look): Look => ({
  x: within(x, 0, 1),
  y: within(y, 0, 1),
  zoom: within(zoom, 0, nearest),
})
export const moved = (look: Look, right: number, down: number): Look => {
  const size = worldSize(look.zoom)
  return steady({ ...look, x: look.x + right / size, y: look.y + down / size })
}
/** Zooms so that the place under a spot stays under it. The spot is in pixels from the middle. */
export function zoomed(look: Look, zoom: number, right = 0, down = 0): Look {
  const next = within(zoom, 0, nearest),
    before = worldSize(look.zoom),
    after = worldSize(next)
  return steady({
    x: look.x + right / before - right / after,
    y: look.y + down / before - down / after,
    zoom: next,
  })
}
export const placeAt = (look: Look, right: number, down: number): Flat => {
  const size = worldSize(look.zoom)
  return { x: look.x + right / size, y: look.y + down / size }
}
/** The closest look that shows all of the places, or the whole world if there are none. */
export function fitted(places: readonly Flat[], { width, height }: Size): Look {
  let [left, right, top, bottom] = [1, 0, 1, 0]
  for (const { x, y } of places) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  if (places.length === 0) [left, right, top, bottom] = [0, 1, 0.12, 0.8]
  const room = (size: number) => Math.max(size - 96, 64) / tile,
    // One place alone shows with the town around it.
    zoom = Math.min(12, Math.log2(room(width) / (right - left)), Math.log2(room(height) / (bottom - top)))
  return steady({ x: (left + right) / 2, y: (top + bottom) / 2, zoom })
}

export interface Pin extends Flat {
  readonly id: string
}
export interface Cluster<One extends Pin> extends Flat {
  readonly pins: readonly One[]
}
/** Pins that would cover each other, together. Moving the map changes nothing here, only zooming does. */
export function clusters<One extends Pin>(pins: readonly One[], zoom: number, apart = 34): readonly Cluster<One>[] {
  const cell = apart / worldSize(zoom),
    found: { readonly x: number; readonly y: number; readonly pins: One[] }[] = [],
    near = new Map<number, (typeof found)[number][]>(),
    // More columns than there can be at the highest zoom.
    row = 2 ** 25
  for (const pin of pins) {
    const column = Math.floor(pin.x / cell),
      line = Math.floor(pin.y / cell)
    let best: (typeof found)[number] | undefined,
      closest = cell ** 2
    for (let down = -1; down <= 1; down++)
      for (let across = -1; across <= 1; across++)
        for (const one of near.get((line + down) * row + column + across) ?? []) {
          const away = (one.x - pin.x) ** 2 + (one.y - pin.y) ** 2
          if (away < closest) [best, closest] = [one, away]
        }
    if (best !== undefined) {
      best.pins.push(pin)
      continue
    }
    const made = { x: pin.x, y: pin.y, pins: [pin] },
      key = line * row + column,
      others = near.get(key)
    found.push(made)
    if (others === undefined) near.set(key, [made])
    else others.push(made)
  }
  return found
}
/** Whether zooming in can never take them apart. */
export const isOnePlace = ({ pins }: Cluster<Pin>): boolean => clusters(pins, nearest).length === 1

export interface Tile {
  readonly key: string
  readonly z: number
  readonly x: number
  readonly y: number
  /** How wide it shows, in pixels. */
  readonly size: number
}
/** The tiles that cover a look. */
export function tilesIn(look: Look, { width, height }: Size): readonly Tile[] {
  const z = Math.min(nearest, Math.max(0, Math.round(look.zoom))),
    count = 2 ** z,
    size = worldSize(look.zoom) / count
  const range = (middle: number, room: number) => {
    const from = Math.max(0, Math.floor((middle * count * size - room / 2) / size)),
      to = Math.min(count - 1, Math.floor((middle * count * size + room / 2) / size))
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, at) => from + at)
  }
  return range(look.y, height).flatMap((y) =>
    range(look.x, width).map((x) => ({ key: `${z}/${x}/${y}`, z, x, y, size })),
  )
}
export const tileAddress = (pattern: string, { z, x, y }: Tile): string =>
  pattern.replaceAll('{z}', String(z)).replaceAll('{x}', String(x)).replaceAll('{y}', String(y))
