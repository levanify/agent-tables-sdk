import type { Change } from '@agent-tables/engine'

/** The session of what AI wrote because of a workflow or a sync. */
export const afterOthers = 'ai after a workflow'
/** Whether it is a change that sets off no workflow, so that workflows, syncs and AI cannot keep each other going. */
export const isQuiet = ({ via, session }: Pick<Change, 'via' | 'session'>): boolean =>
  via === 'workflow' || via === 'sync' || (via === 'ai' && session === afterOthers)
