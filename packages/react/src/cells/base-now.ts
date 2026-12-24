import { atLeast, type Base, canWrite, emptyBase, type Field, type Table } from '@agent-tables/engine'
import { createContext, use } from 'react'
import type { BaseView } from '../host.ts'

/** The base that is open, for inputs that offer its people. */
export const BaseNow = createContext<Base>(emptyBase)
/** What the person who looks may do in it. */
export const MayNow = createContext<Pick<BaseView, 'role' | 'limited'>>({ role: 'owner', limited: false })

/** Whether somebody can write in the cells of a field. */
export type MayWrite = (table: Table, field: Field) => boolean
export function useMayWrite(): MayWrite {
  const base = use(BaseNow),
    { role } = use(MayNow)
  return (table, field) => canWrite(base, table, field, role)
}
/** Whether somebody can change how the base is built: its tables, fields, shared views and screens. */
export const mayBuildIn = ({ role, limited }: Pick<BaseView, 'role' | 'limited'>): boolean =>
  atLeast(role, 'editor') && !limited
export const useMayBuild = (): boolean => mayBuildIn(use(MayNow))
