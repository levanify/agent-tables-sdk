import type { Table } from '@agent-tables/engine'
import { Effect } from 'effect'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Confirm, Dialog } from '../../controls/dialog.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import type { Syncs } from '../../host.ts'
import { program, useProgram } from '../../program.ts'
import { polled, Resource, tried, useAction, useResource } from '../../resource.ts'
import { say, sayCount, sayWhen } from '../../words/say.ts'
import { chosenIn, start, update } from './sync-state.ts'

const often = () =>
  [
    [15, say('Every 15 minutes')],
    [60, say('Every hour')],
    [240, say('Every 4 hours')],
    [720, say('Twice a day')],
    [1_440, say('Once a day')],
  ] as const
function HowOften({
  value,
  change,
}: {
  readonly value: number
  readonly change: (minutes: number) => void
}): ReactNode {
  return (
    <label className="ao-field">
      {say('Read it')}
      <select className="ao-input" value={value} onChange={(event) => change(Number(event.currentTarget.value))}>
        {often().some(([minutes]) => minutes === value) ? null : (
          <option value={value}>{sayCount(value, 'Every {count} minute', 'Every {count} minutes')}</option>
        )}
        {often().map(([minutes, says]) => (
          <option key={minutes} value={minutes}>
            {says}
          </option>
        ))}
      </select>
    </label>
  )
}
const Keeps = ({
  value,
  change,
}: {
  readonly value: boolean
  readonly change: (keeps: boolean) => void
}): ReactNode => (
  <label className="at-tick">
    <input type="checkbox" checked={value} onChange={(event) => change(event.currentTarget.checked)} />
    {say('Keep records here that are gone there')}
  </label>
)

/** Adds a table that is filled from a view of another base, or from a CSV address. */
export function SyncDialog({
  syncs,
  sendTo,
  close,
  added,
}: {
  readonly syncs: Syncs
  /** The hosts a CSV can come from. */
  readonly sendTo: readonly string[]
  readonly close: () => void
  readonly added: (table: string) => void
}): ReactNode {
  const [bases] = useState(() => new Resource(syncs.bases)),
    { value: all, error } = useResource(bases)
  const [model, tell] = useProgram(() =>
      program(start, update, (command, tell) => {
        switch (command.do) {
          case 'read tables':
            return command.base === ''
              ? Effect.void
              : tried(() => syncs.tables(command.base)).pipe(
                  Effect.match({
                    onSuccess: (tables) => tell({ is: 'tables came', tables }),
                    onFailure: (problem) => tell({ is: 'no tables came', problem }),
                  }),
                )
          case 'add':
            // The new table opens even if the dialog was closed meanwhile.
            return tried(() => syncs.add(command.name, command.source)).pipe(
              Effect.match({
                onSuccess: (id) => {
                  added(id)
                  close()
                },
                onFailure: (problem) => tell({ is: 'not added', problem }),
              }),
              Effect.uninterruptible,
            )
        }
      }),
    ),
    { from, name, keeps, base, tables, url, match, minutes, isAdding } = model,
    { table, view } = chosenIn(model)
  return (
    <Dialog
      title={say('Add a table from elsewhere')}
      close={close}
      doneSays={isAdding ? say('Adding') : say('Add')}
      done={() => tell({ is: 'add' })}
      problem={model.problem ?? (from === 'view' ? (error ?? model.tablesProblem) : undefined)}
    >
      <p className="ao-quiet">
        {say(
          'The table follows what it is filled from. What comes from there cannot be changed here, and you can add your own fields beside it. Everybody who has this base sees it.',
        )}
      </p>
      <label className="ao-field">
        {say('From')}
        <select
          className="ao-input"
          value={from}
          onChange={(event) => tell({ is: 'fill in', from: event.currentTarget.value === 'csv' ? 'csv' : 'view' })}
        >
          <option value="view">{say('A view of another base')}</option>
          <option value="csv">{say('A CSV address')}</option>
        </select>
      </label>
      {from === 'view' ? (
        <>
          <label className="ao-field">
            {say('Base')}
            <select
              className="ao-input"
              value={base}
              onChange={(event) => tell({ is: 'pick base', base: event.currentTarget.value })}
            >
              <option value="">{all?.length === 0 ? say('You have no other base') : say('Choose a base')}</option>
              {all?.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="ao-field">
            {say('Table')}
            <select
              className="ao-input"
              value={table?.id ?? ''}
              disabled={base === ''}
              onChange={(event) => tell({ is: 'pick table', table: event.currentTarget.value })}
            >
              <option value="">{say('Choose a table')}</option>
              {tables?.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="ao-field">
            {say('View. What it hides and filters out does not come along')}
            <select
              className="ao-input"
              value={view?.id ?? ''}
              disabled={table === undefined}
              onChange={(event) => tell({ is: 'fill in', view: event.currentTarget.value })}
            >
              {table?.views.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <>
          <label className="ao-field">
            {say('Address')}
            <input
              className="ao-input"
              type="url"
              maxLength={2_000}
              placeholder="https://example.com/stock.csv"
              value={url}
              onChange={(event) => tell({ is: 'fill in', url: event.currentTarget.value })}
            />
            <span className="ao-quiet">
              {sendTo.length === 0
                ? say('This server reads from no other host yet. Its owner can allow hosts with SEND_TO.')
                : say('This server may read from {hosts}.', { hosts: sendTo.join(', ') })}
            </span>
          </label>
          <label className="ao-field">
            {say('Column that tells the records apart')}
            <input
              className="ao-input"
              maxLength={200}
              placeholder={say('The first column')}
              value={match}
              onChange={(event) => tell({ is: 'fill in', match: event.currentTarget.value })}
            />
          </label>
          <HowOften value={minutes} change={(minutes) => tell({ is: 'fill in', minutes })} />
        </>
      )}
      <label className="ao-field">
        {say('Name of the new table')}
        <input
          className="ao-input"
          maxLength={200}
          placeholder={table?.name ?? 'New table'}
          value={name}
          onChange={(event) => tell({ is: 'fill in', name: event.currentTarget.value })}
        />
      </label>
      <Keeps value={keeps} change={(keeps) => tell({ is: 'fill in', keeps })} />
    </Dialog>
  )
}

/** Above a table that is filled from elsewhere: where from, how that goes, and what can be done about it. */
export function SyncBar({
  act,
  syncs,
  table,
  mayEdit,
}: {
  readonly act: Act
  readonly syncs: Syncs
  readonly table: Table
  readonly mayEdit: boolean
}): ReactNode {
  const [list] = useState(() => polled(syncs.list, 15_000)),
    { value } = useResource(list),
    action = useAction(),
    [isStopping, setStopping] = useState(false)
  const now = value?.find((one) => one.table === table.id),
    problem = action.error ?? now?.problem
  const run = (work: () => Promise<void>) =>
    void action.run(() =>
      // Also after a problem, because the server has noted it.
      work().finally(() => list.refresh()),
    )
  return (
    <div className="ao-row at-synced">
      <span className="ao-quiet" role="status">
        {say('Filled from {name}.', { name: table.source?.name ?? '' })}{' '}
        {now?.updated == null ? null : say('Updated {when}.', { when: sayWhen(now.updated) })}{' '}
        {problem == null ? null : <span className="ao-wrong">{problem}</span>}
      </span>
      {!mayEdit ? null : (
        <>
          <Press
            says={action.busy ? say('Updating') : say('Update now')}
            off={action.busy}
            onPress={() => run(() => syncs.update(table.id))}
          />
          {now === undefined ? null : (
            <PopupPress icon="settings" says={say('Settings of what fills this table')} shown={false}>
              {() => (
                <div className="at-menu">
                  {now.setUpBy === undefined ? null : (
                    <span className="ao-quiet">
                      {say('It is read with the access of {name}, who set it up.', { name: now.setUpBy })}
                    </span>
                  )}
                  <Keeps value={now.keeps} change={(keeps) => run(() => syncs.change(table.id, { keeps }))} />
                  {now.minutes === undefined ? null : (
                    <HowOften
                      value={now.minutes}
                      change={(minutes) => run(() => syncs.change(table.id, { minutes }))}
                    />
                  )}
                </div>
              )}
            </PopupPress>
          )}
          <Press says={say('Stop')} onPress={() => setStopping(true)} />
        </>
      )}
      {isStopping ? (
        <Confirm
          title={say('Stop filling {name}?', { name: table.name })}
          says={say('It keeps what is in it now, and can be edited like any other table. You can undo this.')}
          doneSays={say('Stop')}
          close={() => setStopping(false)}
          done={() => act([{ edit: 'stopSync', table: table.id }], `Stop filling ${table.name}`)}
        />
      ) : null}
    </div>
  )
}
