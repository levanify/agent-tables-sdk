/** Everything that a page can ask. */
import { together } from './asking.ts'
import { baseAsks } from './bases.ts'
import { changeAsks } from './changes.ts'
import { inboxAsks } from './inbox.ts'
import { recordAsks } from './records.ts'
import { shareAsks } from './shares.ts'
import { workflowAsks } from './workflows.ts'

export const personAsks = together(
  ...inboxAsks,
  ...baseAsks,
  ...changeAsks,
  ...recordAsks,
  ...workflowAsks,
  ...shareAsks,
)
