import { Resource } from '../../resource.ts'
import { flat, type Look, type Size, worldSize } from './mercator.ts'
import { readLines } from './world.ts'

/** A line on the map, with the box around it, so that what is out of sight is not drawn. */
interface Shape {
  /** In parts of 4,096, as the numbers of a canvas are not exact enough for parts of 1. */
  readonly path: Path2D
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}
export interface World {
  readonly land: readonly Shape[]
  readonly coasts: readonly Shape[]
  readonly borders: readonly Shape[]
}
const parts = 4_096
type Places = ReturnType<typeof readLines>[number]
/** The world is cut open at the far side of the Pacific and at the South Pole. Nothing is there to be seen. */
const isCut = ([fromX, fromY]: Places[number], [toX, toY]: Places[number]): boolean =>
  (Math.abs(fromX) > 179.9 && Math.abs(toX) > 179.9) || (fromY < -89 && toY < -89)
function shapeOf(places: Places, isCoast: boolean): Shape {
  const path = new Path2D()
  let [left, right, top, bottom] = [1, 0, 1, 0]
  for (const [at, place] of places.entries()) {
    const { x, y } = flat({ longitude: place[0], latitude: place[1] }),
      before = places[at - 1]
    if (before === undefined || (isCoast && isCut(before, place))) path.moveTo(x * parts, y * parts)
    else path.lineTo(x * parts, y * parts)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  return { path, left, right, top, bottom }
}
let kept: World | undefined
/** Comes along only when somebody opens a map, and is made into shapes once. */
export const world = new Resource<World>(async () => {
  if (kept !== undefined) return kept
  const { land, borders } = await import('./world.data.ts'),
    rings = readLines(land)
  kept = {
    land: rings.map((ring) => shapeOf(ring, false)),
    coasts: rings.map((ring) => shapeOf(ring, true)),
    borders: readLines(borders).map((line) => shapeOf(line, false)),
  }
  return kept
})

export function drawWorld(canvas: HTMLCanvasElement, { land, coasts, borders }: World, look: Look, size: Size): void {
  const pen = canvas.getContext('2d'),
    sharp = Math.min(2, globalThis.devicePixelRatio || 1),
    width = Math.round(size.width * sharp),
    height = Math.round(size.height * sharp)
  if (pen === null) return
  // Setting a size clears it too, and takes longer.
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
  const style = getComputedStyle(canvas),
    color = (name: string) => style.getPropertyValue(name).trim() || '#888',
    whole = worldSize(look.zoom) * sharp,
    scale = whole / parts,
    halfWide = width / whole / 2,
    halfHigh = height / whole / 2
  const isSeen = ({ left, right, top, bottom }: Shape) =>
    right >= look.x - halfWide && left <= look.x + halfWide && bottom >= look.y - halfHigh && top <= look.y + halfHigh
  pen.setTransform(1, 0, 0, 1, 0, 0)
  pen.clearRect(0, 0, width, height)
  pen.setTransform(scale, 0, 0, scale, width / 2 - look.x * whole, height / 2 - look.y * whole)
  // One path for all of the land, so that lakes stay open.
  const all = new Path2D()
  for (const shape of land) if (isSeen(shape)) all.addPath(shape.path)
  pen.fillStyle = color('--at-land')
  pen.fill(all, 'evenodd')
  pen.lineJoin = 'round'
  const draw = (shapes: readonly Shape[], wide: number, name: string) => {
    pen.lineWidth = (wide * sharp) / scale
    pen.strokeStyle = color(name)
    for (const shape of shapes) if (isSeen(shape)) pen.stroke(shape.path)
  }
  draw(coasts, 0.8, '--at-coast')
  draw(borders, 1, '--at-border')
}
