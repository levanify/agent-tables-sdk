import { accessEdits } from './access.ts'
import { commentEdits } from './comments.ts'
import { copyEdits } from './copies.ts'
import type { Edit } from './edit.ts'
import { matchingEdits } from './matching.ts'
import { planEdits } from './plan.ts'
import { recordEdits } from './records.ts'
import { screenEdits } from './screens.ts'
import { syncEdits } from './syncs.ts'
import { tableEdits } from './tables.ts'
import { templateEdits } from './templates.ts'
import { workflowEdits } from './workflows.ts'

export const edits: readonly Edit[] = [
  ...tableEdits,
  ...recordEdits,
  ...screenEdits,
  ...copyEdits,
  ...matchingEdits,
  ...templateEdits,
  ...commentEdits,
  ...workflowEdits,
  ...accessEdits,
  ...syncEdits,
  ...planEdits,
]
export const editNamed: ReadonlyMap<string, Edit> = new Map(edits.map((edit) => [edit.name, edit]))
