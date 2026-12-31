/** Does all of them, also after one that throws. What was thrown first goes on to whoever asked. */
export function doAll(all: Iterable<() => void>): void {
  const wrong: unknown[] = []
  for (const work of all)
    try {
      work()
    } catch (error) {
      wrong.push(error)
    }
  if (wrong.length > 0) throw wrong[0]
}
/** For an error that nobody waits for: it is seen like that of a promise, and stops nothing. */
export const unheard = (error: unknown): void => void Promise.reject(error)
