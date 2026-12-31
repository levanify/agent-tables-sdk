import { Schema } from 'effect'
import { aiOf, printOf, promptIn } from '../ai.ts'
import { type AiSetting, aiWhens, type Field, type Table } from '../model.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { trimmedText, withDefault } from '../schema.ts'
import { type Json, same } from '../tree.ts'
import type { Puts } from './edit.ts'
import { fieldTakes } from './field-options.ts'

const mostPrompt = 4_000
export const aiInput = Schema.optional(
  Schema.NullOr(
    Schema.Struct({
      prompt: trimmedText(20_000, 1).annotate({
        description: 'What to write, with the fields to read in braces, such as "Sum up {Notes} in one sentence"',
      }),
      when: Schema.Literals(aiWhens).pipe(withDefault('hand')).annotate({
        description:
          'hand: when somebody runs it. changed: also by itself, when a field in the prompt changes. What a person wrote over it stays',
      }),
    }),
  ),
).annotate({
  description:
    'text, long, choice, choices, number, checkbox and date: a language model writes the value from other fields of the record. Null takes that away. run_ai_field runs it',
})
/** Adds what AI should write, with names turned into IDs. A new kind that takes no AI loses the old prompt. */
export function withAi(
  table: Table,
  field: Field,
  input: AiSetting | null | undefined,
  old: Field | undefined,
): Field | Refusal {
  if (input === undefined || input === null) return field
  const was = aiOf(old),
    isKept = was !== undefined && same(input, was)
  if (!fieldTakes(field.kind, 'ai'))
    return isKept
      ? field
      : refuse('invalid', `AI writes text, choices, numbers, dates and checkboxes, and not a ${field.kind} field`)
  // It may name a field that is deleted by now. That is no reason to refuse a new name or option.
  if (isKept) return { ...field, ai: was } as Field
  if (input.prompt.length > mostPrompt) return refuse('too_large', `A prompt has at most ${mostPrompt} characters`)
  const prompt = promptIn(table, input.prompt)
  return isRefusal(prompt) ? prompt : ({ ...field, ai: { prompt, when: input.when } } as Field)
}
/** Notes that this value came from AI. */
export function noteAi(puts: Puts, table: string, record: string, field: string, value: Json): void {
  const at = `tables/${table}/records/${record}/ai`,
    { [field]: _old, ...rest } = (puts.now(at) ?? {}) as Record<string, string>
  puts.set(at, value === null ? rest : { ...rest, [field]: printOf(value) })
}
