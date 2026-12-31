/** What is noted of a run. */
import type { Ran } from '@agent-tables/engine'
import type { Noted } from '../data/work.ts'
import { momentOf } from './moments.ts'

/** `sends` has the place of a step once for each message of it. */
export const notesOf = (steps: readonly Ran[], sends: readonly number[]): readonly Noted[] =>
  steps.map(({ step, says }, at) => {
    const waiting = sends.filter((one) => one === at).length
    return { step, says, ...(waiting === 0 ? {} : { waiting, sent: 0 }) }
  })
/** The notes once a send of the step at this place has gone well or not. `again` says when a failed one is tried again. */
export const notesAfter = (
  notes: readonly Noted[],
  at: number,
  problem: string | undefined,
  again: number | undefined,
): readonly Noted[] =>
  notes.map((step, index) => {
    if (index !== at) return step
    const { waiting = 0, sent = 0, problem: _problem, again: _again, ...rest } = step
    return {
      ...rest,
      waiting: again === undefined ? waiting - 1 : waiting,
      sent: problem === undefined ? sent + 1 : sent,
      ...(problem === undefined ? {} : { problem }),
      ...(again === undefined ? {} : { again: momentOf(again) }),
    }
  })
export const since = (at: string, now: number): number => now - Date.parse(at)
