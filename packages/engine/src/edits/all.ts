import type { Edit } from './edit.ts'
import { recordEdits } from './records.ts'
import { screenEdits } from './screens.ts'
import { tableEdits } from './tables.ts'

export const edits: readonly Edit[] = [...tableEdits, ...recordEdits, ...screenEdits]
export const editNamed: ReadonlyMap<string, Edit> = new Map(edits.map((edit) => [edit.name, edit]))
