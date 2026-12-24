import {
  type Base,
  type Field,
  type FieldOf,
  type Filter,
  fieldsOf,
  howOf,
  type Json,
  nameOf,
  type Rule,
  type Table,
  type Value,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { ValueInput } from '../../cells/input.tsx'
import { Picker } from '../../cells/picker.tsx'
import { Popup } from '../../controls/popup.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { freshRule, isDay, isYesOrNo, shapeOf, testName, testsFor, withTest } from '../fields.ts'
import { isCounted, saidIn, type WhenKey, whenGroups, whenValue } from '../when.ts'

const mostLevels = 3
/** How the value of a rule is typed. What is worked out takes text. */
function valueField(field: Field, test: Rule['test']): Field {
  const { id, name, order } = field,
    shape = shapeOf(field, test)
  if (shape === 'words') return { id, name, order, kind: 'text' }
  if (field.kind === 'person') return { ...field, many: true }
  if (field.kind !== 'checkbox' && isYesOrNo(field)) return { id, name, order, kind: 'checkbox' }
  if (field.kind === 'choice' && shape === 'several') return { ...field, kind: 'choices' } as FieldOf<'choices'>
  if (field.kind === 'counter') return { id, name, order, kind: 'number', format: 'plain', decimals: 0, symbol: '' }
  return field.kind === 'formula' || howOf(field) !== undefined || field.kind === 'long'
    ? { id, name, order, kind: 'text' }
    : field
}
/** Numbers are kept as numbers, so that they compare as numbers. */
function kept(field: Field, value: Json): Rule['value'] {
  if (value === null || value === '') return undefined
  const isNumber =
    field.kind === 'number' || field.kind === 'counter' || field.kind === 'formula' || howOf(field) !== undefined
  if (isNumber && typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value)
  return value as Rule['value']
}
interface EndProps {
  readonly base: Base
  readonly field: Field
  readonly test: Rule['test']
  readonly value: Value | undefined
  readonly label: string
  readonly save: (value: Rule['value']) => void
}
/** One value of a rule: typed, ticked, picked from a list, or a day said in words. */
function EndInput({ base, field, test, value, label, save }: EndProps): ReactNode {
  if (field.kind === 'link' && shapeOf(field, test) === 'several')
    return <RecordsInput base={base} field={field} value={value} label={label} save={save} />
  if (isDay(field) && shapeOf(field, test) === 'one')
    return <DayInput field={field} value={value} label={label} save={save} />
  const as = valueField(field, test)
  // An option that is gone cannot be unticked, so it leaves with the next change.
  const shown =
    as.kind === 'choices' && Array.isArray(value)
      ? as.options.flatMap(({ id }) => (value.includes(id) ? [id] : []))
      : value
  return <ValueInput field={as} value={shown} label={label} save={(next) => save(kept(field, next))} />
}
function DayInput({
  field,
  value,
  label,
  save,
}: Pick<EndProps, 'value' | 'label' | 'save'> & { readonly field: Field }): ReactNode {
  const said = saidIn(value),
    hasTime = said.key === 'time' || (field.kind === 'date' && field.time)
  const { id, name, order } = field
  return (
    <>
      <select
        className="ao-input"
        aria-label={label}
        value={said.key}
        onChange={(event) => save(whenValue({ ...said, key: event.currentTarget.value as WhenKey }, value))}
      >
        <option value="date">{say('Exact date')}</option>
        {hasTime ? <option value="time">{say('Exact date and time')}</option> : null}
        {whenGroups().map(({ name, keys }) => (
          <optgroup key={name} label={name}>
            {keys.map(([key, says]) => (
              <option key={key} value={key}>
                {says}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {said.key === 'date' || said.key === 'time' ? (
        <ValueInput
          field={{ id, name, order, kind: 'date', time: said.key === 'time' }}
          value={value}
          label={say('{label}: the date', { label })}
          save={(next) => save(kept(field, next))}
        />
      ) : isCounted(said.key) ? (
        <ValueInput
          field={{ id, name, order, kind: 'number', format: 'plain', decimals: 0, symbol: '' }}
          value={said.days}
          label={say('{label}: how many days', { label })}
          save={(next) => save(whenValue({ key: said.key, days: Number(next) }))}
        />
      ) : null}
    </>
  )
}
function RecordsInput({
  base,
  field,
  value,
  label,
  save,
}: Omit<EndProps, 'test' | 'field'> & { readonly field: FieldOf<'link'> }): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const target = base.tables[field.table],
    ids: readonly string[] = Array.isArray(value) ? value : [],
    there = ids.filter((id) => target?.records[id] !== undefined),
    names = target === undefined ? [] : there.map((id) => nameOf(base, target, id))
  const close = () => setOpen(false)
  return (
    <span className="at-anchor at-pick">
      <button
        type="button"
        className="ao-input"
        aria-haspopup="dialog"
        aria-label={label}
        onClick={() => setOpen(true)}
      >
        <span className={names.length === 0 ? 'ao-quiet' : 'at-cut'}>
          {names.length > 0 ? names.join(', ') : ids.length > 0 ? say('A deleted record') : say('Choose records')}
        </span>
      </button>
      {isOpen ? (
        <Popup says={field.name} close={close}>
          <Picker
            base={base}
            field={field}
            value={there}
            pick={(next) => save(next.length === 0 ? undefined : [...next])}
            done={close}
          />
        </Popup>
      ) : null}
    </span>
  )
}
function RuleRow({
  base,
  table,
  fields,
  rule,
  change,
  remove,
}: {
  readonly base: Base
  readonly table: Table
  readonly fields: readonly Field[]
  readonly rule: Rule
  readonly change: (rule: Rule) => void
  readonly remove: () => void
}): ReactNode {
  const field = table.fields[rule.field]
  const { test, value, to } = rule
  const tests = field === undefined ? [] : testsFor(field)
  const setEnds = (value: Rule['value'], to: Rule['value']) =>
    change({
      field: rule.field,
      test,
      ...(value === undefined ? {} : { value }),
      ...(to === undefined ? {} : { to }),
    })
  return (
    <div
      className="at-rule"
      role="group"
      aria-label={field === undefined ? say('A rule') : say('Rule about {name}', { name: field.name })}
    >
      <select
        className="ao-input"
        aria-label={say('Field')}
        value={rule.field}
        onChange={(event) => {
          const next = table.fields[event.currentTarget.value]
          if (next !== undefined) change(freshRule(next))
        }}
      >
        {field === undefined ? <option value={rule.field}>{say('A deleted field')}</option> : null}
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
            aria-label={say('Test')}
            value={test}
            onChange={(event) => change(withTest(field, rule, event.currentTarget.value as Rule['test']))}
          >
            {/* An agent can choose a test that is not offered here. */}
            {(tests.includes(test) ? tests : [...tests, test]).map((one) => (
              <option key={one} value={one}>
                {testName(field, one)}
              </option>
            ))}
          </select>
          <span className="at-rule-value">
            {shapeOf(field, test) === 'none' ? null : (
              <EndInput
                base={base}
                field={field}
                test={test}
                value={value}
                label={
                  test === 'between'
                    ? say('{name} from', { name: field.name })
                    : say('Value of {name}', { name: field.name })
                }
                save={(next) => setEnds(next, to)}
              />
            )}
            {test !== 'near' ? null : (
              <label className="at-km">
                <input
                  key={String(to)}
                  className="ao-input"
                  type="number"
                  min={0}
                  step="any"
                  aria-label={say('{name}: at most this many kilometres away', { name: field.name })}
                  defaultValue={to === undefined ? '' : String(to)}
                  onBlur={(event) => {
                    const far = event.currentTarget.valueAsNumber
                    if (far > 0 && far !== to) setEnds(value, far)
                  }}
                />
                {say('km')}
              </label>
            )}
            {test !== 'between' ? null : (
              <>
                <span>{say('and')}</span>
                <EndInput
                  base={base}
                  field={field}
                  test={test}
                  value={to}
                  label={say('{name} up to', { name: field.name })}
                  save={(next) => setEnds(value, next)}
                />
              </>
            )}
          </span>
        </>
      )}
      <IconPress icon="close" says={say('Remove this rule')} onPress={remove} />
    </div>
  )
}
const replaced = <Item,>(list: readonly Item[], at: number, next: Item | undefined): readonly Item[] =>
  list.flatMap((one, index) => (index !== at ? [one] : next === undefined ? [] : [next]))
/** Edits a filter: rules, and groups of rules inside it. */
export function Rules({
  base,
  table,
  fields = fieldsOf(table),
  filter = { match: 'all', rules: [] },
  change,
  level = 1,
}: {
  readonly base: Base
  readonly table: Table
  /** What a rule can be about. */
  readonly fields?: readonly Field[]
  readonly filter?: Filter | undefined
  readonly change: (filter: Filter) => void
  readonly level?: number
}): ReactNode {
  const [first] = fields
  const { match, rules, groups = [] } = filter
  const set = (rules: readonly Rule[], inner: readonly Filter[]) =>
    change({ match, rules, ...(inner.length === 0 ? {} : { groups: inner }) })
  const setGroup = (at: number, next: Filter | undefined) => set(rules, replaced(groups, at, next))
  return (
    <div className="at-rules">
      {rules.length + groups.length < 2 ? null : (
        <label className="ao-row">
          <span>{say('Match')}</span>
          <select
            className="ao-input"
            value={match}
            onChange={(event) => change({ ...filter, match: event.currentTarget.value as Filter['match'] })}
          >
            <option value="all">{say('all of these')}</option>
            <option value="any">{say('any of these')}</option>
          </select>
        </label>
      )}
      {rules.map((rule, at) => (
        <RuleRow
          // Rules have no names of their own, and only change in place.
          key={`${at} ${rule.field}`}
          base={base}
          table={table}
          fields={fields}
          rule={rule}
          change={(next) => set(replaced(rules, at, next), groups)}
          remove={() => set(replaced(rules, at, undefined), groups)}
        />
      ))}
      {groups.map((group, at) => (
        <div
          key={at}
          className="at-rule-group"
          role="group"
          aria-label={say('Group {at} of rules, level {level}', { at: at + 1, level: level + 1 })}
        >
          <Rules
            base={base}
            table={table}
            fields={fields}
            filter={group}
            level={level + 1}
            // A group goes with its last rule.
            change={(next) => setGroup(at, next.rules.length + (next.groups?.length ?? 0) === 0 ? undefined : next)}
          />
          <IconPress icon="close" says={say('Remove this group')} onPress={() => setGroup(at, undefined)} />
        </div>
      ))}
      {first === undefined ? null : (
        <div className="ao-sides">
          <Press icon="plus" says={say('Add a rule')} onPress={() => set([...rules, freshRule(first)], groups)} />
          {level === mostLevels ? null : (
            <Press
              icon="group"
              says={say('Add a group')}
              onPress={() =>
                // A group that matched the same way would change nothing.
                set(rules, [...groups, { match: match === 'all' ? 'any' : 'all', rules: [freshRule(first)] }])
              }
            />
          )}
        </div>
      )}
    </div>
  )
}
