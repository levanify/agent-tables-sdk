import { type Field, type FieldOf, type Filter, fieldsOf, type Json, type Rule, type Table } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { ValueInput } from '../../cells/input.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { isDay, testName, testsFor } from '../fields.ts'

/** How the value of a rule is typed. Worked-out fields and dates take text, so "today+7" fits. */
function valueField(field: Field, test: Rule['test']): Field {
  const { id, name, order } = field
  if (isDay(field) || field.kind === 'link' || test === 'contains' || test === 'containsNot')
    return { id, name, order, kind: 'text' }
  if (field.kind === 'choice' && test === 'anyOf') return { ...field, kind: 'choices' } as FieldOf<'choices'>
  if (field.kind === 'counter') return { id, name, order, kind: 'number', format: 'plain', decimals: 0, symbol: '' }
  return field.kind === 'formula' || field.kind === 'rollup' || field.kind === 'long'
    ? { id, name, order, kind: 'text' }
    : field
}
/** Numbers are kept as numbers, so that they compare as numbers. */
function kept(field: Field, value: Json): Rule['value'] {
  if (value === null || value === '') return undefined
  const isNumber =
    field.kind === 'number' || field.kind === 'counter' || field.kind === 'formula' || field.kind === 'rollup'
  if (isNumber && typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value)
  return value as Rule['value']
}
export function RuleRow({
  table,
  fields = fieldsOf(table),
  rule,
  change,
  remove,
}: {
  readonly table: Table
  readonly fields?: readonly Field[]
  readonly rule: Rule
  readonly change: (rule: Rule) => void
  readonly remove: () => void
}): ReactNode {
  const field = table.fields[rule.field]
  const { test } = rule
  return (
    <div className="at-rule">
      <select
        className="ao-input"
        aria-label="Field"
        value={rule.field}
        onChange={(event) => {
          const next = table.fields[event.currentTarget.value],
            [first] = next === undefined ? [] : testsFor(next)
          if (next !== undefined && first !== undefined)
            change({ field: next.id, test: first, ...(next.kind === 'checkbox' ? { value: true } : {}) })
        }}
      >
        {fields.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      {field === undefined ? null : (
        <>
          <select
            className="ao-input"
            aria-label="Test"
            value={test}
            onChange={(event) => {
              const next = event.currentTarget.value as Rule['test'],
                isSame = valueField(field, next).kind === valueField(field, test).kind
              change({
                field: field.id,
                test: next,
                ...(isSame && rule.value !== undefined ? { value: rule.value } : {}),
              })
            }}
          >
            {testsFor(field).map((one) => (
              <option key={one} value={one}>
                {testName(field, one)}
              </option>
            ))}
          </select>
          {test === 'empty' || test === 'filled' ? (
            <span />
          ) : (
            <span title={isDay(field) ? 'A date such as 2026-01-31, or today, today+7, today-30' : undefined}>
              <ValueInput
                field={valueField(field, test)}
                value={rule.value}
                label={`Value of ${field.name}`}
                save={(value) => {
                  const next = kept(field, value)
                  change({ field: field.id, test, ...(next === undefined ? {} : { value: next }) })
                }}
              />
            </span>
          )}
        </>
      )}
      <IconPress icon="close" says="Remove this rule" onPress={remove} />
    </div>
  )
}
export function Rules({
  table,
  filter = { match: 'all', rules: [] },
  change,
}: {
  readonly table: Table
  readonly filter?: Filter | undefined
  readonly change: (filter: Filter) => void
}): ReactNode {
  const [first] = fieldsOf(table)
  const { match, rules } = filter
  return (
    <div className="at-rules">
      {rules.length < 2 ? null : (
        <label className="ao-row">
          <span>Records that pass</span>
          <select
            className="ao-input"
            value={match}
            onChange={(event) => change({ ...filter, match: event.currentTarget.value as Filter['match'] })}
          >
            <option value="all">all of these</option>
            <option value="any">any of these</option>
          </select>
        </label>
      )}
      {rules.map((rule, at) => (
        <RuleRow
          // Rules have no names of their own, and only change in place.
          key={`${at} ${rule.field}`}
          table={table}
          rule={rule}
          change={(next) => change({ ...filter, rules: rules.map((one, index) => (index === at ? next : one)) })}
          remove={() => change({ ...filter, rules: rules.filter((_, index) => index !== at) })}
        />
      ))}
      {first === undefined ? null : (
        <Press
          icon="plus"
          says="Add a rule"
          onPress={() =>
            change({ ...filter, rules: [...rules, { field: first.id, test: testsFor(first)[0] ?? 'is' }] })
          }
        />
      )}
    </div>
  )
}
