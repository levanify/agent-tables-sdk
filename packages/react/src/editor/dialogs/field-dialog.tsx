import {
  type Base,
  colors,
  type Field,
  fieldsOf,
  formulaShown,
  inOrder,
  type Kind,
  kinds,
  type Option,
  type RawEdit,
  type RollupHow,
  rollupHows,
  type Table,
  takesFrom,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { type BaseHost, newId } from '../../host.ts'
import { colorNames } from '../../words/names.ts'
import { say } from '../../words/say.ts'
import { howNames, kindNames } from '../fields.ts'
import { AiParts } from './ai-parts.tsx'
import { draftOf, FieldParts, partsOf } from './field-parts.tsx'
import { FormulaBox } from './formula-box.tsx'
import { MatchParts, matchOf } from './match-parts.tsx'

type OptionDraft = Pick<Option, 'name' | 'color'> & { readonly id?: string; readonly key: string }
const symbols = ['$', '€', '£', '¥', '₹', 'S$']

export function FieldDialog({
  host,
  act,
  base,
  table,
  field,
  close,
}: {
  readonly host: BaseHost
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
    [link, setLink] = useState(
      field?.kind === 'rollup' || field?.kind === 'lookup' ? field.link : (links[0]?.id ?? ''),
    ),
    [from, setFrom] = useState(field !== undefined && takesFrom(field) ? field.field : ''),
    [how, setHow] = useState<RollupHow>(field?.kind === 'rollup' ? field.how : 'count'),
    [match, setMatch] = useState(() => matchOf(base, table, field)),
    [formula, setFormula] = useState(field?.kind === 'formula' ? formulaShown(table, field) : ''),
    [draft, setDraft] = useState(() => draftOf(base, table, field)),
    [problem, setProblem] = useState<string>()
  // A link stays a link, because its other end is in another table.
  const offered =
    field === undefined ? kinds : field.kind === 'link' ? ['link' as const] : kinds.filter((one) => one !== 'link')
  const linked = table.fields[link],
    linkedTable =
      kind === 'match' ? base.tables[match.table] : linked?.kind === 'link' ? base.tables[linked.table] : undefined,
    isTaken = kind === 'rollup' || kind === 'lookup'

  const save = () => {
    const parts = partsOf(kind, draft, options, format !== 'percent')
    if (kind === 'choice' || kind === 'choices')
      parts['options'] = options.filter((option) => option.name.trim() !== '').map(({ key: _key, ...option }) => option)
    if (kind === 'number') Object.assign(parts, { format, decimals, symbol: format === 'money' ? symbol : '' })
    if (kind === 'date') parts['time'] = time
    if (kind === 'link' && field === undefined) parts['table'] = target
    if (kind === 'formula') parts['formula'] = formula
    if (isTaken) Object.assign(parts, { link, ...(kind === 'rollup' ? { how } : {}) })
    if (kind === 'match') {
      const pairs = match.pairs.filter(({ here, there }) => here !== '' && there !== '')
      if (pairs.length === 0) return setProblem(say('Choose the fields that have to be the same'))
      Object.assign(parts, {
        ...(field === undefined ? { table: match.table } : { fromTable: match.table }),
        pairs,
        how: match.how === '' ? null : match.how,
      })
    }
    if ((isTaken || kind === 'match') && linkedTable?.fields[from] !== undefined)
      Object.assign(parts, field === undefined ? { field: from } : { from })
    if (isTaken && links.length === 0) return setProblem(say('Add a link to another table first'))
    if (name.trim() === '') return setProblem(say('Give the field a name'))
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
      title={field === undefined ? say('New field') : say('Change {name}', { name: field.name })}
      close={close}
      done={save}
      problem={problem}
    >
      <label className="ao-field">
        {say('Name')}
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <label className="ao-field">
        {say('Kind')}
        <select className="ao-input" value={kind} onChange={(event) => setKind(event.currentTarget.value as Kind)}>
          {offered.map((one) => (
            <option key={one} value={one}>
              {kindNames()[one]}
            </option>
          ))}
        </select>
      </label>
      {field === undefined || field.kind === kind ? null : (
        <p className="ao-quiet">
          {say('Every value is read again as the new kind. What does not fit becomes blank. You can undo it.')}
        </p>
      )}
      {kind !== 'choice' && kind !== 'choices' ? null : (
        <fieldset className="at-options">
          <legend>{say('Options')}</legend>
          {options.map((option, at) => (
            <div key={option.key} className="at-option-row">
              <select
                className="ao-input at-color"
                data-color={option.color}
                aria-label={say('Color of {name}', { name: option.name })}
                value={option.color}
                onChange={(event) => changeOption(option.key, { color: event.currentTarget.value as Option['color'] })}
              >
                {colors.map((color) => (
                  <option key={color} value={color}>
                    {colorNames()[color]}
                  </option>
                ))}
              </select>
              <input
                className="ao-input"
                aria-label={say('Option {at}', { at: at + 1 })}
                value={option.name}
                maxLength={200}
                onChange={(event) => changeOption(option.key, { name: event.currentTarget.value })}
              />
              <IconPress
                icon="up"
                says={say('Move up')}
                off={at === 0}
                onPress={() => {
                  const next = [...options]
                  next.splice(at - 1, 0, ...next.splice(at, 1))
                  setOptions(next)
                }}
              />
              <IconPress
                icon="close"
                says={say('Remove')}
                onPress={() => setOptions(options.filter(({ key }) => key !== option.key))}
              />
            </div>
          ))}
          <Press
            icon="plus"
            says={say('Add an option')}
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
            {say('Shown as')}
            <select
              className="ao-input"
              value={format}
              onChange={(event) => {
                const next = event.currentTarget.value as typeof format
                setFormat(next)
                if (next === 'money' && decimals === 0) setDecimals(2)
              }}
            >
              <option value="plain">{say('Plain')}</option>
              <option value="percent">{say('Percent')}</option>
              <option value="money">{say('Money')}</option>
            </select>
          </label>
          <label className="ao-field">
            {say('Decimals')}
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
              {say('Currency')}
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
          {say('With a time')}
        </label>
      )}
      {kind !== 'link' ? null : field !== undefined ? (
        <p className="ao-quiet">
          {say('Links to {table}', {
            table: (field.kind === 'link' ? base.tables[field.table]?.name : undefined) ?? '',
          })}
        </p>
      ) : (
        <label className="ao-field">
          {say('Links to records in')}
          <select
            className="ao-input"
            value={target}
            onChange={(event) => {
              setTarget(event.currentTarget.value)
              setDraft({ ...draft, filter: undefined })
            }}
          >
            {inOrder(base.tables).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <span className="ao-quiet">{say('That table gets a field that shows the links from its side.')}</span>
        </label>
      )}
      {!isTaken ? null : links.length === 0 ? (
        <p className="ao-quiet">{say('This takes values from linked records. Add a link to another table first.')}</p>
      ) : (
        <>
          <label className="ao-field">
            {say('Follow the link')}
            <select
              className="ao-input"
              value={link}
              onChange={(event) => {
                setLink(event.currentTarget.value)
                setDraft({ ...draft, filter: undefined })
              }}
            >
              {links.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="ao-pair">
            {kind === 'lookup' ? null : (
              <label className="ao-field">
                {say('Take')}
                <select
                  className="ao-input"
                  value={how}
                  onChange={(event) => setHow(event.currentTarget.value as RollupHow)}
                >
                  {rollupHows.map((one) => (
                    <option key={one} value={one}>
                      {howNames()[one]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === 'rollup' && how === 'count' ? null : (
              <label className="ao-field">
                {kind === 'lookup' ? say('Show the field') : say('Of the field')}
                <select
                  className="ao-input"
                  required
                  value={from}
                  onChange={(event) => setFrom(event.currentTarget.value)}
                >
                  <option value="">{say('Choose a field')}</option>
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
      {kind !== 'match' ? null : (
        <MatchParts
          base={base}
          table={table}
          field={field}
          match={match}
          from={from}
          change={(next) => {
            // Rules about one table say nothing about another.
            if (next.table !== match.table) setDraft({ ...draft, filter: undefined })
            setMatch(next)
          }}
          take={setFrom}
        />
      )}
      {kind !== 'formula' ? null : <FormulaBox table={table} formula={formula} change={setFormula} />}
      <AiParts
        home={host.ai}
        table={table}
        kind={kind}
        field={field}
        ai={draft.ai}
        change={(ai) => setDraft((now) => ({ ...now, ai }))}
      />
      <FieldParts
        base={base}
        table={table}
        target={kind === 'link' ? base.tables[field?.kind === 'link' ? field.table : target] : linkedTable}
        kind={kind}
        format={format}
        time={time}
        options={options}
        draft={draft}
        change={(parts) => setDraft((now) => ({ ...now, ...parts }))}
      />
    </Dialog>
  )
}
