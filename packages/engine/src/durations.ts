const parts = [
  [/^(\d{1,9}(?:\.\d+)?)h(?:rs?|ours?)?/, 3_600],
  [/^(\d{1,9}(?:\.\d+)?)m(?:ins?|inutes?)?/, 60],
  [/^(\d{1,9}(?:\.\d+)?)s(?:ecs?|econds?)?/, 1],
] as const

/** Reads 1:30, 1:30:15, 90m or 1h 30m as seconds. A bare number counts the smallest part that is shown. */
export function secondsIn(input: unknown, withSeconds: boolean): number | undefined {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input) : undefined
  if (typeof input !== 'string' || input.length > 60) return undefined
  const text = input.toLowerCase().replaceAll(/\s+/g, ''),
    isBelow = text.startsWith('-'),
    size = isBelow ? text.slice(1) : text
  const read = (): number | undefined => {
    const clock = /^(\d{1,9}):([0-5]?\d)(?::([0-5]?\d))?$/.exec(size)
    if (clock !== null) return Number(clock[1]) * 3_600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0)
    if (/^\d{1,12}(\.\d+)?$/.test(size)) return Number(size) * (withSeconds ? 1 : 60)
    let rest = size,
      seconds = 0
    for (const [part, each] of parts) {
      const found = part.exec(rest)
      if (found === null) continue
      seconds += Number(found[1]) * each
      rest = rest.slice(found[0].length)
    }
    return rest === '' && size !== '' ? seconds : undefined
  }
  const seconds = read()
  return seconds === undefined ? undefined : Math.round(isBelow ? -seconds : seconds)
}
export function durationText(seconds: number, withSeconds: boolean): string {
  const whole = Math.abs(withSeconds ? Math.round(seconds) : Math.round(seconds / 60) * 60),
    two = (part: number) => String(part).padStart(2, '0')
  const clock = `${Math.floor(whole / 3_600)}:${two(Math.floor((whole % 3_600) / 60))}`
  return `${seconds < 0 && whole > 0 ? '-' : ''}${clock}${withSeconds ? `:${two(whole % 60)}` : ''}`
}
/** Seconds are left out only when there are none, so nothing is lost on the way out and back in. */
export const exactDuration = (seconds: number): string => durationText(seconds, Math.round(seconds) % 60 !== 0)
