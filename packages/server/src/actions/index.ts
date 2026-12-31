/** Everything an agent or a program can do. */
import { aiActions } from './ai.ts'
import { baseActions } from './bases.ts'
import { editActions } from './edits.ts'
import { exchangeActions } from './exchange.ts'
import { fileActions } from './files.ts'
import { personActions } from './people.ts'
import { recordActions } from './records.ts'
import { shareActions } from './share.ts'
import { workflowActions } from './workflows.ts'

export const actions = [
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
export type ActionName = (typeof actions)[number]['name']
