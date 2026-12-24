import type { Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Confirm, Dialog } from '../../controls/dialog.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import type { Syncs } from '../../host.ts'
import { polled, Resource, useAction, useResource } from '../../resource.ts'
import { say, sayCount, sayWhen } from '../../words/say.ts'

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
  const [from, setFrom] = useState<'view' | 'csv'>('view'),
    [name, setName] = useState(''),
    [keeps, setKeeps] = useState(false),
    [place, setPlace] = useState({ table: '', view: '' }),
    [csv, setCsv] = useState({ url: '', match: '', minutes: 60 })
  const [bases] = useState(() => new Resource(syncs.bases)),
    [chosen, choose] = useState<{
      readonly id: string
      readonly tables: Resource<Awaited<ReturnType<Syncs['tables']>>>
    }>({ id: '', tables: new Resource(async () => []) })
  const { value: all, error } = useResource(bases),
    { value: tables, error: wrong } = useResource(chosen.tables),
    action = useAction()
  const table = tables?.find(({ id }) => id === place.table),
    view = table?.views.find(({ id }) => id === place.view) ?? table?.views[0]
  const done = () =>
    void action.run(async () => {
      if (from === 'view' && (table === undefined || view === undefined))
        throw new Error(say('Choose a base and a table'))
      if (from === 'csv' && csv.url.trim() === '') throw new Error(say('Write the address of the CSV'))
      const { match } = csv
      const id = await syncs.add(name.trim() || (table?.name ?? 'New table'), {
        keeps,
        ...(from === 'view'
          ? { view: { base: chosen.id, table: table?.id ?? '', view: view?.id ?? '' } }
          : {
              csv: {
                url: csv.url.trim(),
                minutes: csv.minutes,
                ...(match.trim() === '' ? {} : { match: match.trim() }),
              },
            }),
      })
      added(id)
      close()
    })
  return (
    <Dialog
      title={say('Add a table from elsewhere')}
      close={close}
      doneSays={action.busy ? say('Adding') : say('Add')}
      done={done}
      problem={action.error ?? (from === 'view' ? (error ?? wrong) : undefined)}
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
          onChange={(event) => setFrom(event.currentTarget.value === 'csv' ? 'csv' : 'view')}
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
              value={chosen.id}
              onChange={(event) => {
                const id = event.currentTarget.value
                setPlace({ table: '', view: '' })
                choose({ id, tables: new Resource(async () => (id === '' ? [] : syncs.tables(id))) })
              }}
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
              disabled={chosen.id === ''}
              onChange={(event) => setPlace({ table: event.currentTarget.value, view: '' })}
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
              onChange={(event) => setPlace({ ...place, view: event.currentTarget.value })}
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
              value={csv.url}
              onChange={(event) => setCsv({ ...csv, url: event.currentTarget.value })}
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
              value={csv.match}
              onChange={(event) => setCsv({ ...csv, match: event.currentTarget.value })}
            />
          </label>
          <HowOften value={csv.minutes} change={(minutes) => setCsv({ ...csv, minutes })} />
        </>
      )}
      <label className="ao-field">
        {say('Name of the new table')}
        <input
          className="ao-input"
          maxLength={200}
          placeholder={table?.name ?? 'New table'}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <Keeps value={keeps} change={setKeeps} />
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
