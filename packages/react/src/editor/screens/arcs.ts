const turn = Math.PI * 2
/** A piece of a ring with a radius of 50, from one part of a turn to another. Without a hole it is a slice. */
export function ring(from: number, to: number, hole: number): string {
  const at = (part: number, radius: number) =>
    `${(Math.sin(part * turn) * radius).toFixed(3)} ${(-Math.cos(part * turn) * radius).toFixed(3)}`
  const large = to - from > 0.5 ? 1 : 0,
    outside = `M${at(from, 50)}A50 50 0 ${large} 1 ${at(to, 50)}`
  return hole === 0 ? `${outside}L0 0Z` : `${outside}L${at(to, hole)}A${hole} ${hole} 0 ${large} 0 ${at(from, hole)}Z`
}
export interface Tile {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
/** Fills a box with tiles whose areas are like these values, each as close to a square as it gets. */
export function tilesOf(values: readonly number[], width: number, height: number): readonly Tile[] {
  const sum = values.reduce((all, value) => all + value, 0),
    tiles: Tile[] = []
  if (sum <= 0) return tiles
  const scale = (width * height) / sum
  let left = { x: 0, y: 0, w: width, h: height },
    at = 0
  /** How far the worst tile of a row is from a square. */
  const worst = (row: readonly number[], side: number): number => {
    const all = row.reduce((one, other) => one + other, 0)
    return Math.max(
      ...row.map((area) => Math.max((side * side * area) / (all * all), (all * all) / (side * side * area))),
    )
  }
  while (at < values.length) {
    const side = Math.max(Math.min(left.w, left.h), 0.001),
      row: number[] = []
    for (const value of values.slice(at)) {
      const area = Math.max(value * scale, 0.001)
      if (row.length > 0 && worst([...row, area], side) > worst(row, side)) break
      row.push(area)
    }
    const all = row.reduce((one, other) => one + other, 0),
      thick = all / side,
      isWide = left.w >= left.h
    let along = 0
    for (const area of row) {
      const long = area / thick
      tiles.push(
        isWide
          ? { x: left.x, y: left.y + along, w: thick, h: long }
          : { x: left.x + along, y: left.y, w: long, h: thick },
      )
      along += long
    }
    left = isWide
      ? { ...left, x: left.x + thick, w: left.w - thick }
      : { ...left, y: left.y + thick, h: left.h - thick }
    at += row.length
  }
  return tiles
}
