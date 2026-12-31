import {
  type Base,
  colors,
  type Field,
  fieldsOf,
  inOrder,
  type Kind,
  kinds,
  type Option,
  type RollupHow,
  rollupHows,
  type Table,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { type BaseHost, newId } from '../../host.ts'
import { program, useProgram } from '../../program.ts'
import { colorNames } from '../../words/names.ts'
import { say } from '../../words/say.ts'
import { howNames, kindNames } from '../fields.ts'
import { AiParts } from './ai-parts.tsx'
import { FieldParts } from './field-parts.tsx'
import { editOf, linksIn, sourceOf, startWith, update } from './field-state.ts'
import { FormulaBox } from './formula-box.tsx'
import { MatchParts } from './match-parts.tsx'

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
  const around = { base, table, field },
    links = linksIn(table)
  const [model, tell] = useProgram(() => program(startWith(around), update)),
    { name, kind, options, format, decimals, symbol, time, target, link, from, how, match, formula, draft } = model
  // A link stays a link, because its other end is in another table.
  const offered =
    field === undefined ? kinds : field.kind === 'link' ? ['link' as const] : kinds.filter((one) => one !== 'link')
  const linkedTable = sourceOf(model, around),
    isTaken = kind === 'rollup' || kind === 'lookup'
  const save = () => {
    const made = editOf(model, around)
    if ('problem' in made) tell({ is: 'refused', problem: made.problem })
    else if (act([made.edit], field === undefined ? `Add the field ${name}` : `Change the field ${name}`)) close()
  }
  return (
    <Dialog
      title={field === undefined ? say('New field') : say('Change {name}', { name: field.name })}
      close={close}
      done={save}
      problem={model.problem}
    >
      <label className="ao-field">
        {say('Name')}
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={name}
          onChange={(event) => tell({ is: 'fill in', name: event.currentTarget.value })}
        />
      </label>
      <label className="ao-field">
        {say('Kind')}
        <select
          className="ao-input"
          value={kind}
          onChange={(event) => tell({ is: 'fill in', kind: event.currentTarget.value as Kind })}
        >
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
                onChange={(event) =>
                  tell({
                    is: 'change option',
                    key: option.key,
                    parts: { color: event.currentTarget.value as Option['color'] },
                  })
                }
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
                onChange={(event) =>
                  tell({ is: 'change option', key: option.key, parts: { name: event.currentTarget.value } })
                }
              />
              <IconPress
                icon="up"
                says={say('Move up')}
                off={at === 0}
                onPress={() => tell({ is: 'move option up', key: option.key })}
              />
              <IconPress
                icon="close"
                says={say('Remove')}
                onPress={() => tell({ is: 'remove option', key: option.key })}
              />
            </div>
          ))}
          <Press icon="plus" says={say('Add an option')} onPress={() => tell({ is: 'add option', key: newId() })} />
        </fieldset>
      )}
      {kind !== 'number' ? null : (
        <div className="ao-pair">
          <label className="ao-field">
            {say('Shown as')}
            <select
              className="ao-input"
              value={format}
              onChange={(event) => tell({ is: 'show as', format: event.currentTarget.value as typeof format })}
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
              onChange={(event) => tell({ is: 'decimals', count: event.currentTarget.valueAsNumber })}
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
                onChange={(event) => tell({ is: 'fill in', symbol: event.currentTarget.value })}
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
          <input
            type="checkbox"
            checked={time}
            onChange={(event) => tell({ is: 'fill in', time: event.currentTarget.checked })}
          />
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
            onChange={(event) => tell({ is: 'link to', table: event.currentTarget.value })}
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
              onChange={(event) => tell({ is: 'follow', link: event.currentTarget.value })}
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
                  onChange={(event) => tell({ is: 'fill in', how: event.currentTarget.value as RollupHow })}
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
                  onChange={(event) => tell({ is: 'fill in', from: event.currentTarget.value })}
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
          change={(next) => tell({ is: 'match', match: next })}
          take={(id) => tell({ is: 'fill in', from: id })}
        />
      )}
      {kind !== 'formula' ? null : (
        <FormulaBox table={table} formula={formula} change={(text) => tell({ is: 'fill in', formula: text })} />
      )}
      <AiParts
        home={host.ai}
        table={table}
        kind={kind}
        field={field}
        ai={draft.ai}
        change={(ai) => tell({ is: 'draft', parts: { ai } })}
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
        change={(parts) => tell({ is: 'draft', parts })}
      />
    </Dialog>
  )
}
