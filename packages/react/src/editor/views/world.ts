/** Lines of places as text: the steps from one to the next, in letters that hold five bits each. */
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
type Lines = readonly (readonly (readonly [longitude: number, latitude: number])[])[]

function packed(step: number): string {
  let rest = step < 0 ? -step * 2 - 1 : step * 2,
    text = ''
  while (rest >= 32) {
    text += letters[32 + (rest % 32)]
    rest = Math.floor(rest / 32)
  }
  return text + letters[rest]
}
/** Each line starts from where the one before it started. `digits` is how many parts a degree has. */
export function packLines(lines: Lines, digits: number): string {
  let from: readonly [number, number] = [0, 0]
  return lines
    .flatMap((line) => {
      const whole = line.map(([x, y]) => [Math.round(x * digits), Math.round(y * digits)] as const),
        kept = whole.filter(([x, y], at) => at === 0 || x !== whole[at - 1]?.[0] || y !== whole[at - 1]?.[1]),
        [first] = kept
      if (first === undefined || kept.length < 2) return []
      let [x, y] = from
      from = first
      const steps = kept.map(([nextX, nextY]) => {
        const step = packed(nextX - x) + packed(nextY - y)
        ;[x, y] = [nextX, nextY]
        return step
      })
      return [steps.join('')]
    })
    .join(' ')
}
export function readLines(text: string, digits = 100): Lines {
  let fromX = 0,
    fromY = 0
  return text.split(' ').map((line) => {
    const places: (readonly [number, number])[] = []
    let x = fromX,
      y = fromY,
      value = 0,
      by = 1,
      isDown = false
    for (const letter of line) {
      const bits = letters.indexOf(letter)
      value += (bits % 32) * by
      by *= 32
      if (bits >= 32) continue
      const step = value % 2 === 1 ? -(value + 1) / 2 : value / 2
      if (isDown) {
        y += step
        if (places.length === 0) [fromX, fromY] = [x, y]
        places.push([x / digits, y / digits])
      } else x += step
      isDown = !isDown
      value = 0
      by = 1
    }
    return places
  })
}
