import type { Place, Widget } from './model.ts'

export const columns = 12
/** The smallest a widget can be, and the tallest. */
export const smallest = 2
const tallest = 30
export interface Placed {
  readonly id: string
  readonly place: Place
}

const between = (low: number, value: number, high: number): number => Math.max(low, Math.min(value, high))
function fitted({ x, y, w, h }: Place): Place {
  const wide = between(smallest, w, columns)
  return { x: between(0, x, columns - wide), y: Math.max(0, y), w: wide, h: between(smallest, h, tallest) }
}
/** Lets every widget rise until it meets another, so none cover each other and no rows stay empty. */
export function settled(items: readonly Placed[], first?: string): readonly Placed[] {
  const bottoms = Array.from({ length: columns }, () => 0)
  return items
    .map(({ id, place }) => ({ id, place: fitted(place) }))
    .sort((a, b) => a.place.y - b.place.y || Number(b.id === first) - Number(a.id === first) || a.place.x - b.place.x)
    .map(({ id, place }) => {
      const y = Math.max(...bottoms.slice(place.x, place.x + place.w))
      bottoms.fill(y + place.h, place.x, place.x + place.w)
      return { id, place: { ...place, y } }
    })
}
const heights: Readonly<Partial<Record<Widget['kind'], number>>> = { number: 3, text: 3, button: 2, review: 9, form: 6 }
export function sizeOf({ kind, wide }: Pick<Widget, 'kind' | 'wide'>): Pick<Place, 'w' | 'h'> {
  if (kind === 'header') return { w: columns, h: 2 }
  return { w: wide ? 8 : 4, h: heights[kind] ?? 5 }
}
/** Where the widgets stand, from the top. Those that were never placed follow the others in rows. */
export function placesOf(widgets: readonly Widget[]): readonly Placed[] {
  const known = widgets.flatMap(({ id, place }) => (place === undefined ? [] : [{ id, place }]))
  let x = 0,
    y = Math.max(0, ...known.map(({ place }) => place.y + place.h)),
    high = 0
  const rest = widgets.flatMap((widget) => {
    if (widget.place !== undefined) return []
    const size = sizeOf(widget)
    if (x + size.w > columns) {
      x = 0
      y += high
      high = 0
    }
    const place = { x, y, ...size }
    x += size.w
    high = Math.max(high, size.h)
    return [{ id: widget.id, place }]
  })
  return settled([...known, ...rest])
}
/** The layout after one widget went to a new place or size. */
export const withPlace = (items: readonly Placed[], id: string, place: Place): readonly Placed[] =>
  settled(
    items.map((item) => (item.id === id ? { id, place } : item)),
    id,
  )
/** One step with the keyboard. It goes past the next widget where one step alone would change nothing. */
export function nudged(items: readonly Placed[], id: string, by: Partial<Place>): readonly Placed[] {
  const from = items.find((item) => item.id === id)?.place
  if (from === undefined) return items
  const { x = 0, y = 0, w = 0, h = 0 } = by
  for (let step = 1; step <= 2 * tallest; step++) {
    const next = withPlace(items, id, {
        x: from.x + x * step,
        y: from.y + y * step,
        w: from.w + w * step,
        h: from.h + h * step,
      }),
      now = next.find((item) => item.id === id)?.place
    if (now !== undefined && (now.x !== from.x || now.y !== from.y || now.w !== from.w || now.h !== from.h)) return next
  }
  return items
}
