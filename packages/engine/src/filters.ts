import type { Filter, Rule } from './model.ts'

/** Every rule of a filter, those in its groups included. */
export const rulesIn = (filter: Filter | undefined): readonly Rule[] =>
  filter === undefined ? [] : [...filter.rules, ...(filter.groups ?? []).flatMap(rulesIn)]

/** The filter with only some of its rules, and without the groups that leaves empty. */
export function keepRules(filter: Filter, keeps: (rule: Rule) => boolean): Filter | undefined {
  const rules = filter.rules.filter(keeps),
    groups = (filter.groups ?? []).flatMap((group) => keepRules(group, keeps) ?? [])
  if (rules.length === 0 && groups.length === 0) return undefined
  return { match: filter.match, rules, ...(groups.length === 0 ? {} : { groups }) }
}

/** A question can depend on one rule or on a whole filter. */
export const asFilter = (when: Rule | Filter): Filter => ('match' in when ? when : { match: 'all', rules: [when] })
