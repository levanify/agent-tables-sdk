import type { KitItem, KitTool } from '@agent-kit/product'
import { isRefusal } from '@agent-tables/engine'
import type { Action } from './action.ts'

/**
 * What Agent Kit reads in `_meta.kit`. Kit has no knowledge of its own about these tools:
 * https://github.com/levanify/agent-kit/blob/main/docs/product-contract.md
 */
export function kitTool({ kit, reads, panel }: Action, page: string) {
  if (kit === undefined) return {}
  const { home, ...rest } = kit
  const contract: KitTool = {
    ...{ v: 1, actionVersion: 1, scope: reads ? 'read' : 'write', retry: reads ? 'read' : 'reconcile' },
    ...rest,
    ...(home === undefined ? {} : { home: { search: home } }),
  }
  const ui = { opens: { resourceUri: page }, only: { visibility: ['app'] } }
  return { _meta: { kit: contract, ...(panel && { ui: ui[panel] }) } }
}

/** Refusals that are about the request. Any other can mean that somebody lost their access. */
const aboutTheRequest = new Set<string>(['invalid', 'too_large', 'no_change', 'changed_since'])
interface Listed {
  readonly id: string
  readonly title: string
  readonly updated: string
}
export function kitResult({ kit }: Action, result: object) {
  if (kit === undefined) return {}
  if (isRefusal(result)) return aboutTheRequest.has(result.refused) ? { _meta: { kit: { refused: 'request' } } } : {}
  if (kit.home === undefined) return {}
  const { bases } = result as { readonly bases: readonly Listed[] }
  const items = bases.slice(0, 30).map(
    ({ id, title, updated }): KitItem => ({
      ...{ id, title, type: 'base', at: updated },
      open: { tool: 'read_base', arguments: { base: id } },
    }),
  )
  return { _meta: { kit: { items } } }
}
