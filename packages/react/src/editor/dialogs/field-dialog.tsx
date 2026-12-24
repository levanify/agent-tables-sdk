import {
  type Base,
  colors,
  type Field,
  fieldsOf,
  formulaShown,
  functionNames,
  type How,
  hows,
  inOrder,
  type Kind,
  kinds,
  type Option,
  type RawEdit,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { kindNames } from '../fields.ts'

type OptionDraft = Pick<Option, 'name' | 'color'> & { readonly id?: string; readonly key: string }
const howNames: Readonly<Record<How, string>> = {
  count: 'Count',
  sum: 'Sum',
  average: 'Average',
  min: 'Smallest',
  max: 'Largest',
  list: 'List',
}
const symbols = ['$', '€', '£', '¥', '₹', 'S$']

export function FieldDialog({
  act,
  base,
  table,
  field,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly field?: Field
  readonly close: () => void
}): ReactNode {
  const links = fieldsOf(table).filter((one) => one.kind === 'link')
  const [name, setName] = useState(field?.name ?? ''),
    [kind, setKind] = useState<Kind>(field?.kind ?? 'text'),
    [options, setOptions] = useState<readonly OptionDraft[]>(
      field?.kind === 'choice' || field?.kind === 'choices'
        ? field.options.map((option) => ({ ...option, key: option.id }))
        : [],
    ),
    [format, setFormat] = useState(field?.kind === 'number' ? field.format : 'plain'),
    [decimals, setDecimals] = useState(field?.kind === 'number' ? field.decimals : 0),
    [symbol, setSymbol] = useState((field?.kind === 'number' ? field.symbol : '') || '$'),
    [time, setTime] = useState(field?.kind === 'date' && field.time),
    [target, setTarget] = useState(inOrder(base.tables).find(({ id }) => id !== table.id)?.id ?? table.id),
    [link, setLink] = useState(field?.kind === 'rollup' ? field.link : (links[0]?.id ?? '')),
    [from, setFrom] = useState(field?.kind === 'rollup' ? field.field : ''),
    [how, setHow] = useState<How>(field?.kind === 'rollup' ? field.how : 'count'),
    [formula, setFormula] = useState(field?.kind === 'formula' ? formulaShown(table, field) : ''),
    [problem, setProblem] = useState<string>()
  // A link stays a link, because its other end is in another table.
  const offered =
    field === undefined ? kinds : field.kind === 'link' ? ['link' as const] : kinds.filter((one) => one !== 'link')
  const linked = table.fields[link],
    linkedTable = linked?.kind === 'link' ? base.tables[linked.table] : undefined

  const save = () => {
    const parts: Record<string, unknown> = {}
    if (kind === 'choice' || kind === 'choices')
      parts['options'] = options.filter((option) => option.name.trim() !== '').map(({ key: _key, ...option }) => option)
    if (kind === 'number') Object.assign(parts, { format, decimals, symbol: format === 'money' ? symbol : '' })
    if (kind === 'date') parts['time'] = time
    if (kind === 'link' && field === undefined) parts['table'] = target
    if (kind === 'formula') parts['formula'] = formula
    if (kind === 'rollup')
      Object.assign(parts, {
        link,
        how,
        ...(from === '' || linkedTable?.fields[from] === undefined
          ? {}
          : { [field === undefined ? 'field' : 'from']: from }),
      })
    if (kind === 'rollup' && links.length === 0) return setProblem('Add a link to another table first')
    if (name.trim() === '') return setProblem('Give the field a name')
    const edit: RawEdit =
      field === undefined
        ? { edit: 'addField', table: table.id, field: { name: name.trim(), kind, ...parts } }
        : { edit: 'changeField', table: table.id, field: field.id, name: name.trim(), kind, ...parts }
    return act([edit], field === undefined ? `Add the field ${name}` : `Change the field ${name}`) ? close() : undefined
  }
  const changeOption = (key: string, parts: Partial<OptionDraft>) =>
    setOptions(options.map((option) => (option.key === key ? { ...option, ...parts } : option)))
  return (
    <Dialog
      title={field === undefined ? 'New field' : `Change ${field.name}`}
      close={close}
      done={save}
      problem={problem}
    >
      <label className="ao-field">
        Name
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <label className="ao-field">
        Kind
        <select className="ao-input" value={kind} onChange={(event) => setKind(event.currentTarget.value as Kind)}>
          {offered.map((one) => (
            <option key={one} value={one}>
              {kindNames[one]}
            </option>
          ))}
        </select>
      </label>
      {field === undefined || field.kind === kind ? null : (
        <p className="ao-quiet">
          Every value is read again as the new kind. What does not fit becomes blank. You can undo it.
        </p>
      )}
      {kind !== 'choice' && kind !== 'choices' ? null : (
        <fieldset className="at-options">
          <legend>Options</legend>
          {options.map((option, at) => (
            <div key={option.key} className="at-option-row">
              <select
                className="ao-input at-color"
                data-color={option.color}
                aria-label={`Colour of ${option.name}`}
                value={option.color}
                onChange={(event) => changeOption(option.key, { color: event.currentTarget.value as Option['color'] })}
              >
                {colors.map((color) => (
                  <option key={color}>{color}</option>
                ))}
              </select>
              <input
                className="ao-input"
                aria-label={`Option ${at + 1}`}
                value={option.name}
                maxLength={200}
                onChange={(event) => changeOption(option.key, { name: event.currentTarget.value })}
              />
              <IconPress
                icon="up"
                says="Move up"
                off={at === 0}
                onPress={() => {
                  const next = [...options]
                  next.splice(at - 1, 0, ...next.splice(at, 1))
                  setOptions(next)
                }}
              />
              <IconPress
                icon="close"
                says="Remove"
                onPress={() => setOptions(options.filter(({ key }) => key !== option.key))}
              />
            </div>
          ))}
          <Press
            icon="plus"
            says="Add an option"
            onPress={() =>
              setOptions([
                ...options,
                { key: newId(), name: '', color: colors[(options.length + 1) % colors.length] ?? 'gray' },
              ])
            }
          />
        </fieldset>
      )}
      {kind !== 'number' ? null : (
        <div className="ao-pair">
          <label className="ao-field">
            Shown as
            <select
              className="ao-input"
              value={format}
              onChange={(event) => {
                const next = event.currentTarget.value as typeof format
                setFormat(next)
                if (next === 'money' && decimals === 0) setDecimals(2)
              }}
            >
              <option value="plain">Plain</option>
              <option value="percent">Percent</option>
              <option value="money">Money</option>
            </select>
          </label>
          <label className="ao-field">
            Decimals
            <input
              className="ao-input"
              type="number"
              min={0}
              max={8}
              value={decimals}
              onChange={(event) =>
                setDecimals(Math.max(0, Math.min(8, Math.round(event.currentTarget.valueAsNumber || 0))))
              }
            />
          </label>
          {format !== 'money' ? null : (
            <label className="ao-field">
              Currency
              <input
                className="ao-input"
                list="at-symbols"
                maxLength={5}
                value={symbol}
                onChange={(event) => setSymbol(event.currentTarget.value)}
              />
              <datalist id="at-symbols">
                {symbols.map((one) => (
                  <option key={one} value={one} />
                ))}
              </datalist>
            </label>
          )}
        </div>
      )}
      {kind !== 'date' ? null : (
        <label className="at-tick">
          <input type="checkbox" checked={time} onChange={(event) => setTime(event.currentTarget.checked)} />
          With a time
        </label>
      )}
      {kind !== 'link' ? null : field !== undefined ? (
        <p className="ao-quiet">Links to {field.kind === 'link' ? base.tables[field.table]?.name : ''}</p>
      ) : (
        <label className="ao-field">
          Links to records in
          <select className="ao-input" value={target} onChange={(event) => setTarget(event.currentTarget.value)}>
            {inOrder(base.tables).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <span className="ao-quiet">That table gets a field that shows the links from its side.</span>
        </label>
      )}
      {kind !== 'rollup' ? null : links.length === 0 ? (
        <p className="ao-quiet">A rollup takes values from linked records. Add a link to another table first.</p>
      ) : (
        <>
          <label className="ao-field">
            Follow the link
            <select className="ao-input" value={link} onChange={(event) => setLink(event.currentTarget.value)}>
              {links.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="ao-pair">
            <label className="ao-field">
              Take the
              <select className="ao-input" value={how} onChange={(event) => setHow(event.currentTarget.value as How)}>
                {hows.map((one) => (
                  <option key={one} value={one}>
                    {howNames[one]}
                  </option>
                ))}
              </select>
            </label>
            {how === 'count' ? null : (
              <label className="ao-field">
                of
                <select
                  className="ao-input"
                  required
                  value={from}
                  onChange={(event) => setFrom(event.currentTarget.value)}
                >
                  <option value="">Choose a field</option>
                  {linkedTable === undefined
                    ? null
                    : fieldsOf(linkedTable).map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                </select>
              </label>
            )}
          </div>
        </>
      )}
      {kind !== 'formula' ? null : (
        <label className="ao-field">
          Formula
          <textarea
            className="ao-input at-formula"
            rows={3}
            spellCheck={false}
            placeholder={'{Price} * {Amount}'}
            value={formula}
            onChange={(event) => setFormula(event.currentTarget.value)}
          />
          <span className="ao-quiet">
            Fields go in braces:{' '}
            {fieldsOf(table)
              .slice(0, 4)
              .map(({ name }) => `{${name}}`)
              .join(', ')}
            . Functions: {functionNames.join(', ')}.
          </span>
        </label>
      )}
    </Dialog>
  )
}
