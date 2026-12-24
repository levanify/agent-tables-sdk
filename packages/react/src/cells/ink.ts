import { type Ink, mostDots, packInk } from '@agent-tables/engine'

type Dot = Ink[number][number]
/** How far a dot lies from the straight line between two others. */
function off([x, y]: Dot, [fromX, fromY]: Dot, [toX, toY]: Dot): number {
  const across = toX - fromX,
    down = toY - fromY,
    long = across ** 2 + down ** 2,
    part = long === 0 ? 0 : Math.max(0, Math.min(1, ((x - fromX) * across + (y - fromY) * down) / long))
  return Math.hypot(x - fromX - part * across, y - fromY - part * down)
}
/** The line without the dots that nobody would miss. */
function thinned(line: Ink[number], least: number): Ink[number] {
  const kept = new Set([0, line.length - 1]),
    open: (readonly [number, number])[] = [[0, line.length - 1]]
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [from, to] = next,
      start = line[from],
      end = line[to]
    let far = least,
      at: number | undefined
    for (let one = from + 1; one < to; one++) {
      const dot = line[one],
        away = dot === undefined || start === undefined || end === undefined ? 0 : off(dot, start, end)
      if (away > far) [far, at] = [away, one]
    }
    if (at === undefined) continue
    kept.add(at)
    open.push([from, at], [at, to])
  }
  return line.filter((_, at) => kept.has(at))
}
/** What is kept of some lines, with fewer dots for as long as there are too many. Undefined if they never fit. */
export function inkFrom(lines: Ink): string | undefined {
  for (let least = 0.6; least < 40; least *= 2) {
    const thin = lines.map((line) => thinned(line, least))
    if (thin.reduce((total, line) => total + line.length, 0) <= mostDots) return packInk(thin)
  }
  return undefined
}
/** The lines as the shape of an SVG path, which is made here and never comes from anybody else. */
export const inkPath = (lines: Ink): string =>
  lines
    .map(
      ([first = [0, 0], ...rest]) =>
        // One dot is a line to itself, which a round pen shows.
        `M${first.join(' ')}L${(rest.length === 0 ? [first] : rest).map((dot) => dot.join(' ')).join(' ')}`,
    )
    .join('')
