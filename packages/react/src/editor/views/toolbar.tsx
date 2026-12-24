import { type Field, type FieldOf, type Filter, fieldsOf, nameField, type Table, type View } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import type { Act } from '../../cells/input.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { Rules } from '../dialogs/rules.tsx'
import { changeView, isDay } from '../fields.ts'

export function Toolbar({
  act,
  table,
  view,
  search,
  setSearch,
  exportCsv,
  mayEdit,
}: {
  readonly act: Act
  readonly table: Table
  readonly view: View
  readonly search: string
  readonly setSearch: (text: string) => void
  readonly exportCsv: () => void
  readonly mayEdit: boolean
}): ReactNode {
  const change = (parts: Readonly<Record<string, unknown>>, says: string) => act([changeView(table, view, parts)], says)
  const fields = fieldsOf(table),
    rules = view.filter?.rules.length ?? 0,
    hidden = view.hidden.filter((id) => table.fields[id] !== undefined).length
  const isDated = view.kind === 'calendar' || view.kind === 'timeline'
  return (
    <div className="at-tools">
      {!mayEdit ? null : (
        <>
          <PopupPress icon="filter" says={rules === 0 ? 'Filter' : `Filter (${rules})`} on={rules > 0} wide>
            {() => (
              <Rules
                table={table}
                filter={view.filter}
                change={(filter: Filter) =>
                  change({ filter: filter.rules.length === 0 ? null : filter }, 'Change the filter')
                }
              />
            )}
          </PopupPress>
          {isDated ? null : (
            <PopupPress
              icon="sort"
              says={view.sorts.length === 0 ? 'Sort' : `Sort (${view.sorts.length})`}
              on={view.sorts.length > 0}
            >
              {() => <Sorts table={table} view={view} change={(sorts) => change({ sorts }, 'Change the order')} />}
            </PopupPress>
          )}
          {view.kind !== 'grid' ? null : (
            <FieldChoice
              icon="group"
              says="Group"
              fields={fields}
              value={view.group}
              none="No groups"
              pick={(group) => change({ group }, 'Change the groups')}
            />
          )}
          {view.kind !== 'kanban' ? null : (
            <FieldChoice
              icon="kanban"
              says="Lanes"
              fields={fields.filter((field): field is FieldOf<'choice'> => field.kind === 'choice')}
              value={view.group}
              pick={(group) => change({ group }, 'Change the lanes')}
            />
          )}
          {!isDated ? null : (
            <FieldChoice
              icon="calendar"
              says={view.kind === 'timeline' ? 'Starts' : 'Date'}
              fields={fields.filter(isDay)}
              value={view.start}
              pick={(start) => change({ start }, 'Change the date')}
            />
          )}
          {view.kind !== 'timeline' ? null : (
            <FieldChoice
              icon="calendar"
              says="Ends"
              fields={fields.filter(isDay)}
              value={view.end}
              none="One day"
              pick={(end) => change({ end }, 'Change the end')}
            />
          )}
          {isDated ? null : (
            <PopupPress icon="settings" says={hidden === 0 ? 'Fields' : `Fields (${hidden} hidden)`} on={hidden > 0}>
              {() => (
                <div className="at-menu at-ticks">
                  {fields.map((field) => (
                    <label key={field.id}>
                      <input
                        type="checkbox"
                        checked={!view.hidden.includes(field.id) || field === nameField(table)}
                        disabled={field === nameField(table)}
                        onChange={(event) =>
                          change(
                            {
                              hidden: event.currentTarget.checked
                                ? view.hidden.filter((id) => id !== field.id)
                                : [...view.hidden, field.id],
                            },
                            'Change the fields shown',
                          )
                        }
                      />
                      {field.name}
                    </label>
                  ))}
                </div>
              )}
            </PopupPress>
          )}
        </>
      )}
      <Press icon="download" says="CSV" onPress={exportCsv} />
      <span className="ao-spread" />
      <input
        type="search"
        className="ao-input at-search"
        aria-label="Search this table"
        placeholder="Search"
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
    </div>
  )
}
function Sorts({
  table,
  view: { sorts },
  change,
}: {
  readonly table: Table
  readonly view: View
  readonly change: (sorts: View['sorts']) => void
}): ReactNode {
  const free = fieldsOf(table).filter(({ id }) => !sorts.some(({ field }) => field === id))
  return (
    <div className="at-rules">
      {sorts.map((sort, at) => (
        <div key={sort.field} className="ao-row">
          <span className="at-cut">{table.fields[sort.field]?.name}</span>
          <Press
            icon={sort.down ? 'down' : 'up'}
            says={sort.down ? 'Largest first' : 'Smallest first'}
            onPress={() => change(sorts.map((one, index) => (index === at ? { ...one, down: !one.down } : one)))}
          />
          <IconPress icon="close" says="Remove" onPress={() => change(sorts.filter((_, index) => index !== at))} />
        </div>
      ))}
      <select
        className="ao-input"
        aria-label="Add a field to sort by"
        value=""
        onChange={(event) => change([...sorts, { field: event.currentTarget.value, down: false }])}
      >
        <option value="">{sorts.length === 0 ? 'Sort by' : 'Then by'}</option>
        {free.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </div>
  )
}
function FieldChoice({
  icon,
  says,
  fields,
  value,
  none,
  pick,
}: {
  readonly icon: 'group' | 'kanban' | 'calendar'
  readonly says: string
  readonly fields: readonly Field[]
  readonly value: string | undefined
  readonly none?: string
  readonly pick: (field: string | null) => void
}): ReactNode {
  const now = fields.find(({ id }) => id === value)
  return (
    <PopupPress
      icon={icon}
      says={now === undefined ? says : `${says}: ${now.name}`}
      on={now !== undefined && none !== undefined}
    >
      {(close) => (
        <div className="at-menu">
          {[...(none === undefined ? [] : [{ id: null, name: none }]), ...fields].map((field) => (
            <button
              key={field.id}
              type="button"
              className="ao-press at-menu-item"
              aria-pressed={(value ?? null) === field.id}
              onClick={() => {
                close()
                pick(field.id)
              }}
            >
              {field.name}
            </button>
          ))}
        </div>
      )}
    </PopupPress>
  )
}
