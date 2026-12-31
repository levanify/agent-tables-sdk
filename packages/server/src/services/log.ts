/** The log says what happened and the whole error beside it, as a line of its own without anything before it. */
import { Cause, Logger, LogLevel } from 'effect'
import * as Console from 'effect/Console'

const plain = Logger.make<unknown, void>(({ message, logLevel, cause, fiber }) => {
  const console = fiber.getRef(Console.Console),
    said = [message].flat()
  const all = Cause.hasInterruptsOnly(cause) || cause.reasons.length === 0 ? said : [...said, Cause.squash(cause)]
  if (LogLevel.isGreaterThanOrEqualTo(logLevel, 'Warn')) console.error(...all)
  else console.log(...all)
})
export const plainLog = Logger.layer([plain])
