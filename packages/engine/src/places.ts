import type { Json } from './tree.ts'

/** Degrees north and east. */
export interface Point {
  readonly latitude: number
  readonly longitude: number
}
/** What the text of a location says. The address is empty where there is only a point. */
export interface Located {
  readonly address: string
  readonly point?: Point
}
export const longestPlace = 1_000

const degrees = (letters: string) => String.raw`([-+]?\d{1,3}(?:\.\d+)?)\s*°?\s*([${letters}])?`,
  both = `${degrees('NS')}\\s*[,;]\\s*${degrees('EW')}`,
  alone = new RegExp(`^${both}$`, 'i'),
  after = new RegExp(`^(.*\\S)\\s*\\(\\s*${both}\\s*\\)$`, 'i')
/** About 10 cm, which is closer than any phone knows. */
const rounded = (value: number): number => Number(value.toFixed(6)) + 0
export const isPoint = ({ latitude, longitude }: Point): boolean =>
  Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180

/** Reads "1.3521, 103.8198", "Name (1.3521, 103.8198)" or only an address. The point can lie outside the world. */
function readPlace(text: string): Located {
  // Strangers send these too, and the patterns take far too long for a very long text. It is refused later on.
  if (text.length > longestPlace) return { address: text }
  const plain = text.trim().replaceAll(/\s*[\r\n]+\s*/g, ', '),
    [, address = '', latitude, north = '', longitude, east = ''] = after.exec(plain) ?? [
      ...(alone.exec(plain)?.toSpliced(1, 0, '') ?? []),
    ]
  if (latitude === undefined || longitude === undefined) return { address: plain }
  return {
    address,
    point: {
      latitude: rounded(Number(latitude) * (north.toUpperCase() === 'S' ? -1 : 1)),
      longitude: rounded(Number(longitude) * (east.toUpperCase() === 'W' ? -1 : 1)),
    },
  }
}
export function placeText({ address, point }: Located): string {
  if (point === undefined) return address
  const numbers = `${rounded(point.latitude)}, ${rounded(point.longitude)}`
  return address === '' ? numbers : `${address} (${numbers})`
}
/** What is kept for something that was typed, pasted or sent. Undefined if it is no place, or not on Earth. */
export function placeIn(input: Json): string | undefined {
  let place: Located | undefined
  if (typeof input === 'string') place = readPlace(input)
  else if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    const { address = '', latitude = null, longitude = null, ...rest } = input as Readonly<Record<string, Json>>
    if (typeof address !== 'string' || Object.keys(rest).length > 0) return undefined
    const plain = readPlace(address)
    if (latitude === null && longitude === null) place = plain
    else if (typeof latitude === 'number' && typeof longitude === 'number')
      place = { address: plain.address, point: { latitude, longitude } }
  }
  return place === undefined || (place.point !== undefined && !isPoint(place.point)) ? undefined : placeText(place)
}
export const placeOf = (value: unknown): Located => readPlace(typeof value === 'string' ? value : '')
/** The point of a location. Undefined if it is only an address. */
export function pointOf(value: unknown): Point | undefined {
  const { point } = placeOf(value)
  return point !== undefined && isPoint(point) ? point : undefined
}

/** How far it is in kilometres, along the surface. */
export function distance(from: Point, to: Point): number {
  const turn = Math.PI / 180,
    north = Math.sin(((to.latitude - from.latitude) * turn) / 2) ** 2,
    east = Math.sin(((to.longitude - from.longitude) * turn) / 2) ** 2,
    part = north + Math.cos(from.latitude * turn) * Math.cos(to.latitude * turn) * east
  return 2 * 6_371.0088 * Math.asin(Math.min(1, Math.sqrt(part)))
}
