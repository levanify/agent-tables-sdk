import { type RefCallback, type UIEvent, useState } from 'react'

export interface Seen {
  readonly top: number
  readonly left: number
  readonly width: number
  readonly height: number
}
const seenIn = (box: HTMLElement): Seen => ({
  top: box.scrollTop,
  left: box.scrollLeft,
  width: box.clientWidth,
  height: box.clientHeight,
})
const same = (a: Seen, b: Seen) => a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height

/** Which part of a scrolling box is on the screen. */
export function useSeen(): readonly [Seen, RefCallback<HTMLElement>, (event: UIEvent<HTMLElement>) => void] {
  const [seen, setSeen] = useState<Seen>({ top: 0, left: 0, width: 1_200, height: 800 })
  const look = (box: HTMLElement) =>
    setSeen((before) => {
      const next = seenIn(box)
      return same(before, next) ? before : next
    })
  const watch: RefCallback<HTMLElement> = (box) => {
    if (box === null) return undefined
    const observer = new ResizeObserver(() => look(box))
    observer.observe(box)
    return () => observer.disconnect()
  }
  return [seen, watch, (event) => look(event.currentTarget)]
}
