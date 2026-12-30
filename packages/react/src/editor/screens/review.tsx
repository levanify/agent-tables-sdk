import {
  atLeast,
  type Choice,
  cell,
  fieldsOf,
  hasWords,
  nameField,
  nameOf,
  type Reviewed,
  type ReviewWidget,
  type Row,
  textOf,
  wordsIn,
  writable,
} from '@agent-tables/engine'
import { type KeyboardEvent, type ReactNode, useDeferredValue, useId, useRef, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import { Icon } from '../../controls/icon.tsx'
import { IconPress } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { Comments } from '../comments.tsx'
import { FieldOfRecord } from '../record-panel.tsx'
import { kindIcons } from '../views/kind-icons.ts'
import { lockedOf, type OnPage, onlyEditors } from './page-widgets.tsx'

const mostListed = 200
/** Records on the left, and the chosen one on the right with what can be done about it. */
export function ReviewShow({
  host,
  act,
  now,
  openRecord,
  widget,
  seen: { rows, row },
  choose,
}: OnPage & {
  readonly widget: ReviewWidget
  readonly seen: Reviewed
  readonly choose: (choice: Choice) => void
}): ReactNode {
  const { base, role, me } = now,
    mayWrite = useMayWrite(),
    table = base.tables[widget.table],
    list = useRef<HTMLDivElement>(null),
    id = useId()
  const [search, setSearch] = useState(''),
    // A phone shows the list or the record.
    [isOpen, open] = useState(false)
  const words = wordsIn(useDeferredValue(search))
  if (table === undefined) return null
  const found =
      words === ''
        ? rows
        : rows.filter((one) => fieldsOf(table).some((field) => hasWords(base, table, one, field, words))),
    at = row === undefined ? -1 : found.indexOf(row),
    listed = found.slice(0, Math.max(mostListed, at + 50)),
    mayEdit = atLeast(role, 'editor'),
    own = nameField(table),
    fields = widget.fields.flatMap(({ field, edits }) => {
      const one = table.fields[field]
      return one === undefined ? [] : [{ field: one, edits }]
    }),
    [under] = fields.filter(({ field }) => field !== own)
  const pick = (next: Row | undefined) => {
    if (next !== undefined) choose({ record: next.id, at: rows.indexOf(next) })
  }
  const step = (event: KeyboardEvent) => {
    const to = { ArrowDown: Math.min(found.length - 1, at + 1), ArrowUp: Math.max(0, at - 1) }[event.key]
    if (to === undefined || event.altKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    pick(found[to])
    requestAnimationFrame(() =>
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }),
    )
  }
  const press = ({ label, values }: NonNullable<ReviewWidget['buttons']>[number]) => {
    if (row === undefined) return
    const edit = {
      edit: 'setValues',
      table: table.id,
      records: [{ id: row.id, values: writable(base, table, values, me.id) }],
    }
    if (!act([edit], label)) return
    // The one after it in the list comes up, once this one has left.
    const here = rows.indexOf(row),
      next = found[at + 1] ?? found[at - 1],
      then = next === undefined ? here : rows.indexOf(next)
    choose({ record: row.id, at: Math.max(0, then > here ? then - 1 : then), moves: true })
  }
  const buttons = (widget.buttons ?? []).map((one) => ({
    ...one,
    isDead: Object.keys(writable(base, table, one.values, me.id)).length === 0,
    locked: lockedOf(table, Object.keys(one.values), mayWrite),
  }))
  return (
    <div className="at-review" data-open={isOpen}>
      <div className="at-review-list">
        <input
          type="search"
          className="ao-input"
          aria-label={say('Search {name}', { name: table.name })}
          aria-controls={id}
          placeholder={say('Search')}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          onKeyDown={step}
        />
        <div
          ref={list}
          id={id}
          className="at-review-records"
          role="listbox"
          aria-label={say('{name} to go through', { name: table.name })}
          aria-activedescendant={at < 0 || row === undefined ? undefined : `${id} ${row.id}`}
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && row !== undefined) open(true)
            else step(event)
          }}
        >
          {listed.map((one) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the list around the records handles the keys
            <div
              key={one.id}
              id={`${id} ${one.id}`}
              role="option"
              tabIndex={-1}
              aria-selected={one === row}
              className="at-review-record"
              onClick={() => {
                pick(one)
                open(true)
              }}
            >
              <span className="at-cut">{nameOf(base, table, one.id)}</span>
              {under === undefined ? null : (
                <span className="at-cut ao-quiet at-review-under">
                  {textOf(base, under.field, cell(base, table, one, under.field), table)}
                </span>
              )}
            </div>
          ))}
          {found.length > listed.length ? (
            <p className="ao-quiet">
              {say('and {count} more. Search to find them.', { count: found.length - listed.length })}
            </p>
          ) : null}
          {found.length > 0 ? null : (
            <p className="ao-quiet">
              {rows.length === 0 ? say('Nothing left to go through.') : say('No record has these words.')}
            </p>
          )}
        </div>
      </div>
      {row === undefined ? (
        <div className="at-review-one">
          <p className="ao-empty">
            {rows.length === 0 ? say('Nothing left to go through.') : say('Choose a record from the list.')}
          </p>
        </div>
      ) : (
        <section
          className="at-review-one"
          aria-label={nameOf(base, table, row.id)}
          // Who works on a record keeps it, also when a change takes it off the list.
          onFocusCapture={() => choose({ record: row.id, at: Math.max(0, rows.indexOf(row)) })}
        >
          <div className="ao-panel-head">
            <span className="at-review-back">
              <IconPress icon="left" says={say('Back to the list')} onPress={() => open(false)} />
            </span>
            <h4 className="at-cut">{nameOf(base, table, row.id)}</h4>
            <span className="ao-quiet">
              {at < 0 ? say('Off the list') : say('{at} of {count}', { at: at + 1, count: found.length })}
            </span>
            <IconPress icon="up" says={say('Previous record')} off={at < 1} onPress={() => pick(found[at - 1])} />
            <IconPress
              icon="down"
              says={say('Next record')}
              off={at === found.length - 1}
              onPress={() => pick(found[at + 1])}
            />
          </div>
          <div key={row.id} className="at-review-fields">
            {fields.map(({ field, edits }) => (
              <div key={field.id} className="ao-field">
                <span className="at-field-name">
                  <Icon name={kindIcons[field.kind]} />
                  {field.name}
                </span>
                <FieldOfRecord
                  host={host}
                  act={act}
                  view={now}
                  table={table}
                  row={row}
                  field={field}
                  mayWrite={edits && mayWrite(table, field)}
                  open={(next) => openRecord(next.table, next.record)}
                />
              </div>
            ))}
            {widget.comments === true ? (
              <Comments key={`comments ${row.id}`} host={host} act={act} view={now} table={table} row={row} />
            ) : null}
          </div>
          {buttons.length === 0 ? null : (
            <div className="at-review-buttons">
              {buttons.map((one, index) => (
                <button
                  key={index}
                  type="button"
                  className="ao-press at-decide"
                  data-look={one.color === undefined ? 'plain' : 'quiet'}
                  data-color={one.color}
                  disabled={!mayEdit || one.isDead || one.locked !== undefined}
                  title={one.isDead ? say('What this set is gone') : one.locked}
                  onClick={() => press(one)}
                >
                  {one.label}
                </button>
              ))}
              {mayEdit ? null : <span className="ao-quiet">{onlyEditors()}</span>}
              {!mayEdit ? null : (
                <span className="ao-quiet">{buttons.find(({ locked }) => locked !== undefined)?.locked}</span>
              )}
              {!buttons.some(({ isDead }) => isDead) ? null : (
                <span className="ao-quiet">{say('What a button set is gone.')}</span>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
