export function pointIn(
  element: Element,
  event: { readonly clientX: number; readonly clientY: number },
): { readonly x: number; readonly y: number } {
  const box = element.getBoundingClientRect()
  return { x: event.clientX - box.left, y: event.clientY - box.top }
}
export function onPage(
  element: Element,
  { x, y }: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  const box = element.getBoundingClientRect()
  return { x: box.left + x, y: box.top + y }
}
export interface Scrolled {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
export const scrolledTo = (element: Element): Scrolled => ({
  x: element.scrollLeft,
  y: element.scrollTop,
  width: element.clientWidth,
  height: element.clientHeight,
})
export function scrollTo(element: Element, x: number, y: number): void {
  if (Math.abs(element.scrollLeft - x) >= 0.5) element.scrollLeft = x
  if (Math.abs(element.scrollTop - y) >= 0.5) element.scrollTop = y
}
export const isApple = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform)
