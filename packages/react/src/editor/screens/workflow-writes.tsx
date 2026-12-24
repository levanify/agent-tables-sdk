import { canType, type Field, fieldsOf, type Scope, type Table, type Value, type Written } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { ValueInput } from '../../cells/input.tsx'
import { IconPress } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { MixedText, type StepNames } from './workflow-mixed.tsx'

type Writes = Readonly<Record<string, Written>>
interface Way {
  readonly key: string
  readonly says: string
  readonly written: Written
}
const keyOf = (written: Written): string =>
  'value' in written
    ? 'value'
    : 'text' in written
      ? 'text'
      : 'from' in written
        ? `${written.of ?? ''} ${written.from}`
        : `${written.of ?? ''} record`
/** Everything a field can be given. */
function waysFor(field: Field, scope: Scope, names: StepNames): readonly Way[] {
  const sources = [
    ...(scope.table === undefined
      ? []
      : [
          {
            of: undefined,
            table: scope.table,
            nameOf: (field: string) => say('its {field}', { field }),
            record: say('that record'),
          },
        ]),
    ...[...scope.steps].map(([of, table]) => {
      const name = names.get(of) ?? table.name
      return { of, table, nameOf: (field: string) => `${name}: ${field}`, record: name }
    }),
  ]
  const all: { readonly says: string; readonly written: Written }[] = [
    ...(field.kind === 'link' ? [] : [{ says: say('this value'), written: { value: '' } }]),
    { says: say('text with values'), written: { text: '' } },
    ...sources.flatMap(({ of, table, nameOf, record }) => {
      const step = of === undefined ? {} : { of }
      return [
        ...(field.kind === 'link' && field.table === table.id
          ? [{ says: record, written: { record: true as const, ...step } }]
          : []),
        ...fieldsOf(table)
          .filter((one) => field.kind !== 'link' || (one.kind === 'link' && one.table === field.table))
          .map((one) => ({ says: nameOf(one.name), written: { from: one.id, ...step } })),
      ]
    }),
  ]
  return all.map((one) => ({ ...one, key: keyOf(one.written) }))
}
/** The fields that a step writes, each with where its value comes from. */
export function WritesEditor({
  scope,
  names,
  target,
  values,
  change,
  addSays = say('Write a field'),
}: {
  readonly scope: Scope
  readonly names: StepNames
  readonly target: Table | undefined
  readonly values: Writes
  readonly change: (values: Writes) => void
  readonly addSays?: string
}): ReactNode {
  if (target === undefined) return <p className="ao-wrong">{say('This table is gone.')}</p>
  const free = fieldsOf(target).filter((field) => canType(field) && values[field.id] === undefined)
  const startOf = (field: Field): Written =>
    field.kind === 'link'
      ? (waysFor(field, scope, names).find(({ written }) => 'record' in written)?.written ?? { text: '' })
      : { value: field.kind === 'checkbox' ? true : '' }
  return (
    <div className="at-rules">
      {Object.entries(values).map(([id, written]) => {
        const field = target.fields[id]
        const { [id]: _gone, ...rest } = values
        const put = (next: Written) => change({ ...values, [id]: next })
        const remove = (
          <IconPress
            icon="close"
            says={say('Remove {name}', { name: field?.name ?? say('the deleted field') })}
            onPress={() => change(rest)}
          />
        )
        if (field === undefined)
          return (
            <div key={id} className="at-rule">
              <span className="ao-wrong">{say('A deleted field')}</span>
              <span />
              <span />
              {remove}
            </div>
          )
        const ways = waysFor(field, scope, names),
          key = keyOf(written)
        return (
          <div key={id} className="at-rule">
            <span className="at-cut">{field.name}</span>
            <select
              className="ao-input"
              aria-label={say('Where {name} comes from', { name: field.name })}
              value={key}
              onChange={(event) => {
                const next = ways.find((way) => way.key === event.currentTarget.value)
                if (next !== undefined) put(next.written)
              }}
            >
              {ways.some((way) => way.key === key) ? null : (
                <option value={key}>{say('something that is gone')}</option>
              )}
              {ways.map((way) => (
                <option key={way.key} value={way.key}>
                  {way.says}
                </option>
              ))}
            </select>
            {'text' in written ? (
              <MixedText
                isBare
                says={field.name}
                scope={scope}
                names={names}
                value={written.text}
                save={(text) => put({ text })}
              />
            ) : 'value' in written && field.kind !== 'link' ? (
              <ValueInput
                // "today+7" has to fit as well.
                field={field.kind === 'date' ? { id, name: field.name, order: 0, kind: 'text' } : field}
                value={written.value}
                save={(value) => put({ value: (value ?? '') as Value })}
              />
            ) : (
              <span />
            )}
            {remove}
          </div>
        )
      })}
      {free.length === 0 ? null : (
        <select
          className="ao-input"
          aria-label={addSays}
          value=""
          onChange={(event) => {
            const field = target.fields[event.currentTarget.value]
            if (field !== undefined) change({ ...values, [field.id]: startOf(field) })
          }}
        >
          <option value="">{`${addSays}…`}</option>
          {free.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
