import { type AiSetting, aiOf, type Field, inputsOf, isByAi, type Row, type Table } from '@agent-tables/engine'
import { z } from 'zod'
import type { Resource } from './resource.ts'
import { say, sayCount, sayList } from './words/say.ts'

/** What waits for AI in one field, and what went wrong. */
export interface AiQueue {
  readonly waiting: ReadonlySet<string>
  /** Why some of those that wait have to wait longer. */
  readonly trouble: string | undefined
  readonly problems: ReadonlyMap<string, string>
}
export interface AiNow {
  /** Whether the server has a key for an AI service. */
  readonly isOn: boolean
  readonly usedToday: number
  readonly mostADay: number
  readonly queueOf: (table: string, field: string) => AiQueue
}
/** A server that lets AI write fields. */
export interface AiHome {
  readonly now: Resource<AiNow>
  /** Has AI write the field in these records, also where somebody wrote something. Throws with the reason if it cannot. */
  readonly run: (table: string, field: string, records: readonly string[]) => Promise<void>
  /** Takes back what waits and forgets problems, in all of the field if no records are named. */
  readonly stop: (table: string, field: string, records?: readonly string[]) => Promise<void>
}
const nothing: AiQueue = { waiting: new Set(), trouble: undefined, problems: new Map() }
/** What the server says about it, in a form that is quick to look things up in. */
export const aiNow = z
  .object({
    isOn: z.boolean(),
    usedToday: z.number(),
    mostADay: z.number(),
    fields: z.array(
      z.object({
        table: z.string(),
        field: z.string(),
        waiting: z.array(z.string()),
        trouble: z.string().optional(),
        problems: z.array(z.object({ record: z.string(), says: z.string() })),
      }),
    ),
  })
  .transform(({ fields, ...rest }): AiNow => {
    const queues = new Map(
      fields.map(({ table, field, waiting, trouble, problems }) => [
        `${table}/${field}`,
        {
          waiting: new Set(waiting),
          trouble,
          problems: new Map(problems.map(({ record, says }) => [record, says] as const)),
        },
      ]),
    )
    return { ...rest, queueOf: (table, field) => queues.get(`${table}/${field}`) ?? nothing }
  })

export const isAtLimit = ({ usedToday, mostADay }: AiNow): boolean => usedToday >= mostADay
export const limitSays = (now: AiNow): string =>
  isAtLimit(now)
    ? sayCount(
        now.usedToday,
        'AI has been asked {count} time in this base today, and that is the limit. What waits goes on tomorrow.',
        'AI has been asked {count} times in this base today, and that is the limit. What waits goes on tomorrow.',
      )
    : sayCount(
        now.usedToday,
        'AI has been asked {count} time in this base today. The limit is {most} a day.',
        'AI has been asked {count} times in this base today. The limit is {most} a day.',
        { most: now.mostADay },
      )

export const readBy = (table: Table, ai: AiSetting): string =>
  sayList(
    inputsOf(ai).map((id) => table.fields[id]?.name ?? say('a deleted field')),
    'disjunction',
  )

export type AiCellNow = { readonly is: 'idle' | 'waiting' | 'problem'; readonly says: string }
/** How AI stands with one value, in words. */
export function aiCellNow(now: AiNow | undefined, table: Table, row: Row, field: Field): AiCellNow {
  const ai = aiOf(field),
    queue = now?.queueOf(table.id, field.id) ?? nothing,
    problem = queue.problems.get(row.id)
  if (problem !== undefined) return { is: 'problem', says: `${problem}.`.replace(/([.!?])\.$/, '$1') }
  if (now !== undefined && queue.waiting.has(row.id))
    return {
      is: 'waiting',
      says: isAtLimit(now)
        ? limitSays(now)
        : queue.trouble === undefined
          ? say('Waiting for AI.')
          : say('Waiting for AI. {trouble}, so it is tried again by itself.', { trouble: queue.trouble }),
    }
  if (now?.isOn === false)
    return { is: 'idle', says: say('This server has no key for an AI service, so AI writes nothing.') }
  if (ai === undefined) return { is: 'idle', says: '' }
  const names = readBy(table, ai),
    isBlank = row.values[field.id] === undefined
  const says = isByAi(row, field.id)
    ? ai.when === 'changed'
      ? say('AI wrote this, and writes it again when {names} changes.', { names })
      : say('AI wrote this. It stays until somebody runs it again.')
    : isBlank
      ? ai.when === 'changed'
        ? say('AI writes this when {names} changes.', { names })
        : say('AI writes this when somebody runs it.')
      : ai.when === 'changed'
        ? say('AI did not write this, so it stays when {names} changes. Running AI replaces it.', { names })
        : say('AI did not write this. Running AI replaces it.')
  return { is: 'idle', says }
}
