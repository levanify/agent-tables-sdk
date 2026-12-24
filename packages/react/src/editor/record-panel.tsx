import { atLeast, cell, type Field, fieldsOf, isWorkedOut, nameOf, type Row, type Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { type Act, PickField, pickFor, ValueInput } from '../cells/input.tsx'
import { CellShow } from '../cells/show.tsx'
import { Icon } from '../controls/icon.tsx'
import { IconPress, Press } from '../controls/press.tsx'
import type { BaseHost, BaseView } from '../host.ts'
import { kindIcons } from './views/kind-icons.ts'

export interface Opened {
  readonly table: string
  readonly record: string
}
export function RecordPanel({
  host,
  act,
  view,
  opened,
  open,
  close,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly view: BaseView
  readonly opened: Opened
  readonly open: (next: Opened) => void
  readonly close: () => void
}): ReactNode {
  const { base, role } = view,
    table = base.tables[opened.table],
    row = table?.records[opened.record]
  if (table === undefined || row === undefined) return null
  const mayEdit = atLeast(role, 'editor')
  return (
    <aside
      className="ao-panel at-record"
      aria-label={nameOf(base, table, row.id)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close()
      }}
    >
      <div className="ao-panel-head">
        <span className="at-cut">{nameOf(base, table, row.id)}</span>
        <span className="ao-spread" />
        {!mayEdit ? null : (
          <IconPress
            icon="bin"
            says="Delete this record"
            onPress={() => {
              if (act([{ edit: 'deleteRecords', table: table.id, records: [row.id] }], 'Delete a record')) close()
            }}
          />
        )}
        <IconPress icon="close" says="Close" onPress={close} />
      </div>
      <div className="ao-panel-part">
        {fieldsOf(table).map((field) => (
          <div key={field.id} className="ao-field">
            <span className="at-field-name">
              <Icon name={kindIcons[field.kind]} />
              {field.name}
            </span>
            <FieldOfRecord
              host={host}
              act={act}
              view={view}
              table={table}
              row={row}
              field={field}
              mayEdit={mayEdit}
              open={open}
            />
          </div>
        ))}
        <p className="ao-quiet">
          Made by {row.by} on {new Date(row.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
        </p>
      </div>
      <Comments act={act} view={view} table={table} row={row} />
    </aside>
  )
}
function FieldOfRecord({
  host,
  act,
  view: { base },
  table,
  row,
  field,
  mayEdit,
  open,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly view: BaseView
  readonly table: Table
  readonly row: Row
  readonly field: Field
  readonly mayEdit: boolean
  readonly open: (next: Opened) => void
}): ReactNode {
  const value = cell(base, table, row, field)
  if (field.kind === 'link') {
    const target = base.tables[field.table]
    return (
      <>
        {!Array.isArray(value) || target === undefined ? null : (
          <span className="at-chips">
            {(value as readonly string[]).map((id) => (
              <button
                key={id}
                type="button"
                className="at-chip at-record-chip"
                onClick={() => open({ table: target.id, record: id })}
              >
                {nameOf(base, target, id)}
              </button>
            ))}
          </span>
        )}
        {mayEdit ? (
          <PickField
            base={base}
            table={table}
            field={field}
            value={value}
            {...pickFor(host, act, table, row.id, field, value)}
          />
        ) : null}
      </>
    )
  }
  if (!mayEdit || isWorkedOut(field))
    return (
      <span className="at-read">
        <CellShow base={base} table={table} field={field} value={value} />
      </span>
    )
  if (field.kind === 'choice' || field.kind === 'choices')
    return (
      <PickField
        base={base}
        table={table}
        field={field}
        value={value}
        {...pickFor(host, act, table, row.id, field, value)}
      />
    )
  return (
    <ValueInput
      field={field}
      value={value}
      save={(next) =>
        act(
          [{ edit: 'setValues', table: table.id, records: [{ id: row.id, values: { [field.id]: next } }] }],
          `Change ${field.name}`,
        )
      }
    />
  )
}
function Comments({
  act,
  view: { base, role, me },
  table,
  row,
}: {
  readonly act: Act
  readonly view: BaseView
  readonly table: Table
  readonly row: Row
}): ReactNode {
  const [text, setText] = useState('')
  const mayComment = atLeast(role, 'commenter')
  const comments = Object.values(base.comments)
    .filter((one) => one.table === table.id && one.record === row.id)
    .sort((a, b) => (a.at < b.at ? -1 : 1))
  const send = () => {
    if (text.trim() !== '' && act([{ edit: 'addComment', table: table.id, record: row.id, text }], 'Comment'))
      setText('')
  }
  if (comments.length === 0 && !mayComment) return null
  return (
    <section className="ao-panel-part" aria-label="Comments">
      <h3 className="ao-panel-title">Comments</h3>
      {comments.map((comment) => (
        <div key={comment.id} className="ao-thread" data-open={comment.done ? 'no' : 'yes'}>
          <div className="ao-row">
            <b>{comment.byName}</b>
            <span className="ao-quiet">
              {new Date(comment.at).toLocaleDateString(undefined, { dateStyle: 'medium' })}
            </span>
          </div>
          <p>{comment.text}</p>
          {!mayComment ? null : (
            <div className="ao-row">
              <Press
                says={comment.done ? 'Open again' : 'Done'}
                onPress={() =>
                  act(
                    [{ edit: 'setCommentDone', comment: comment.id, done: !comment.done }],
                    comment.done ? 'Open a comment' : 'Finish a comment',
                  )
                }
              />
              {comment.by !== me.id && role !== 'owner' ? null : (
                <Press
                  says="Delete"
                  onPress={() => act([{ edit: 'deleteComment', comment: comment.id }], 'Delete a comment')}
                />
              )}
            </div>
          )}
        </div>
      ))}
      {!mayComment ? null : (
        <div className="ao-writing">
          <textarea
            className="ao-input"
            rows={2}
            aria-label="Write a comment"
            placeholder="Write a comment"
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send()
            }}
          />
          <div className="ao-panel-buttons">
            <Press says="Comment" look="main" off={text.trim() === ''} onPress={send} />
          </div>
        </div>
      )}
    </section>
  )
}
