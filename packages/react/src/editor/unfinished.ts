import { type Answers, isSection, type OpenForm } from '@agent-tables/engine'
import { z } from 'zod'

const shape = z.object({ answers: z.record(z.string(), z.json()), names: z.record(z.string(), z.string()) })
/** Answers that somebody has not sent yet, and the names of the records they chose. */
export interface Unfinished {
  readonly answers: Answers
  readonly names: Readonly<Record<string, string>>
}

/** Without files, which the server forgets after a day, and without what only the address may fill in. */
function worthKeeping({ form, table }: OpenForm, answers: Answers): Answers {
  return Object.fromEntries(
    form.questions.flatMap((item) => {
      if (isSection(item) || item.hidden === true || table.fields[item.field]?.kind === 'files') return []
      const answer = answers[item.field]
      return answer === undefined ? [] : [[item.field, answer]]
    }),
  )
}
// A browser can refuse to keep anything, for one inside a frame on another site. Then the answers are just not kept.
export function readUnfinished(place: string, open: OpenForm): Unfinished | undefined {
  try {
    const kept = shape.safeParse(JSON.parse(localStorage.getItem(place) ?? 'null')).data
    return kept === undefined ? undefined : { ...kept, answers: worthKeeping(open, kept.answers) }
  } catch {
    return undefined
  }
}
export function keepUnfinished(place: string, open: OpenForm, { answers, names }: Unfinished): void {
  try {
    localStorage.setItem(place, JSON.stringify({ answers: worthKeeping(open, answers), names }))
  } catch {}
}
export function forgetUnfinished(place: string): void {
  try {
    localStorage.removeItem(place)
  } catch {}
}
