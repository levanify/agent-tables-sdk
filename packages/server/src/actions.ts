import type { Action } from './action.ts'
import { aiActions } from './actions/ai.ts'
import { baseActions } from './actions/bases.ts'
import { editActions } from './actions/edits.ts'
import { exchangeActions } from './actions/exchange.ts'
import { fileActions } from './actions/files.ts'
import { personActions } from './actions/people.ts'
import { recordActions } from './actions/records.ts'
import { shareActions } from './actions/share.ts'
import { workflowActions } from './actions/workflows.ts'

const all = [
  ...baseActions,
  ...recordActions,
  ...editActions,
  ...exchangeActions,
  ...fileActions,
  ...workflowActions,
  ...aiActions,
  ...personActions,
  ...shareActions,
] as const
export type ActionName = (typeof all)[number]['name']
/** Everything an agent or a program can do. */
export const actions: readonly Action<ActionName>[] = all
