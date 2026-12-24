import type { Lifetime } from './lifetime.ts'

export function oncePerFrame(lifetime: Lifetime, draw: () => void): () => void {
  let asked = false
  return () => {
    if (asked) return
    asked = true
    lifetime.frame(() => {
      asked = false
      draw()
    })
  }
}
export interface Surface {
  readonly context: CanvasRenderingContext2D
  readonly width: number
  readonly height: number
  readonly sharpness: number
}
export function surfaceOf(canvas: HTMLCanvasElement): Surface | undefined {
  const context = canvas.getContext('2d'),
    sharpness = window.devicePixelRatio,
    width = canvas.clientWidth,
    height = canvas.clientHeight
  if (context === null) return undefined
  const wide = Math.round(width * sharpness),
    high = Math.round(height * sharpness)
  if (canvas.width !== wide) canvas.width = wide
  if (canvas.height !== high) canvas.height = high
  context.setTransform(sharpness, 0, 0, sharpness, 0, 0)
  return { context, width, height, sharpness }
}
export function watchSize(element: Element, changed: () => void): () => void {
  const size = new ResizeObserver(changed)
  size.observe(element)
  return () => {
    size.disconnect()
  }
}
