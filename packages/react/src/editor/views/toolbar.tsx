import {
  type Base,
  canBeLane,
  type Field,
  type Filter,
  fieldsIn,
  fieldsOf,
  groupsOf,
  nameField,
  rulesIn,
  type Sort,
  type Table,
  type View,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import type { Act } from '../../cells/input.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { Rules } from '../dialogs/rules.tsx'
import { changeView, isDay } from '../fields.ts'
import { ColorMenu, HeightMenu } from './view-menus.tsx'
import { ViewSetup } from './view-setup.tsx'

export function Toolbar({
  act,
  base,
  table,
  view,
  search,
  setSearch,
  findNext,
  exchange,
  mayEdit,
  more,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly search: string
  readonly setSearch: (text: string) => void
  /** Goes to the next or previous match, where the view can. */
  readonly findNext: ((way: 1 | -1) => void) | undefined
  /** The ways in and out for files. */
  readonly exchange: ReactNode
  readonly mayEdit: boolean
  readonly more?: ReactNode
}): ReactNode {
  const change = (parts: Readonly<Record<string, unknown>>, says: string) => act([changeView(table, view, parts)], says)
  const fields = fieldsOf(table),
    rules = rulesIn(view.filter).length,
    hidden = view.hidden.filter((id) => table.fields[id] !== undefined).length
  const isLocked = view.locked === true,
    groups = groupsOf(table, view)
  const isDated = view.kind === 'calendar' || view.kind === 'timeline' || view.kind === 'gantt'
  // A chart has one color for each part, and shows no fields.
  const isChart = view.kind === 'chart'
  return (
    <div className="at-tools">
      {!isLocked ? null : mayEdit ? (
        <Press
          icon="lock"
          says={say('Locked. Unlock to change')}
          onPress={() => change({ locked: false }, 'Unlock a view')}
        />
      ) : (
        <span className="ao-quiet">{say('Locked view')}</span>
      )}
      {!mayEdit || isLocked ? null : (
        <>
          <PopupPress
            icon="filter"
            says={rules === 0 ? say('Filter') : say('Filter ({count})', { count: rules })}
            on={rules > 0}
            wide
          >
            {() => (
              <Rules
                base={base}
                table={table}
                filter={view.filter}
                change={(filter: Filter) =>
                  change({ filter: rulesIn(filter).length === 0 ? null : filter }, 'Change the filter')
                }
              />
            )}
          </PopupPress>
          {view.kind === 'calendar' || isChart ? null : (
            <PopupPress
              icon="sort"
              says={view.sorts.length === 0 ? say('Sort') : say('Sort ({count})', { count: view.sorts.length })}
              on={view.sorts.length > 0}
            >
              {() => (
                <Sorts table={table} sorts={view.sorts} change={(sorts) => change({ sorts }, 'Change the order')} />
              )}
            </PopupPress>
          )}
          {view.kind !== 'grid' ? null : (
            <>
              <PopupPress
                icon="group"
                says={
                  groups.length === 0
                    ? say('Group')
                    : say('Group: {fields}', {
                        fields: groups.map(({ field }) => table.fields[field]?.name).join(', '),
                      })
                }
                on={groups.length > 0}
              >
                {() => (
                  <>
                    <Sorts
                      table={table}
                      sorts={groups}
                      change={(next) => change({ groups: next }, 'Change the groups')}
                      says={say('Group by')}
                      most={3}
                    />
                    {groups.length === 0 ? null : (
                      <label className="at-tick">
                        <input
                          type="checkbox"
                          checked={view.hideEmptyGroups === true}
                          onChange={(event) =>
                            change({ hideEmptyGroups: event.currentTarget.checked }, 'Change the groups')
                          }
                        />
                        {say('Hide empty groups')}
                      </label>
                    )}
                  </>
                )}
              </PopupPress>
              <PopupPress icon="rowHeight" says={say('Row height')} on={(view.rowHeight ?? 'short') !== 'short'}>
                {(close) => (
                  <HeightMenu
                    view={view}
                    pick={(rowHeight) => {
                      close()
                      change({ rowHeight }, 'Change the row height')
                    }}
                  />
                )}
              </PopupPress>
            </>
          )}
          {view.kind !== 'timeline' ? null : (
            <FieldChoice
              icon="group"
              says={say('Group')}
              fields={fields}
              value={view.group}
              none={say('No groups')}
              pick={(group) => change({ group }, 'Change the groups')}
            />
          )}
          {view.kind !== 'kanban' ? null : (
            <FieldChoice
              icon="kanban"
              says={say('Lanes')}
              fields={fields.filter(canBeLane)}
              value={view.group}
              pick={(group) => change({ group }, 'Change the lanes')}
            />
          )}
          {(view.kind !== 'gallery' && view.kind !== 'kanban') ||
          !fields.some(({ kind }) => kind === 'files') ? null : (
            <FieldChoice
              icon="gallery"
              says={say('Cover')}
              fields={fields.filter(({ kind }) => kind === 'files')}
              value={view.cover}
              none={say('No cover')}
              pick={(cover) => change({ cover }, 'Change the cover')}
            />
          )}
          {!isDated ? null : (
            <FieldChoice
              icon="calendar"
              says={view.kind === 'calendar' ? say('Date') : say('Starts')}
              fields={fields.filter(isDay)}
              value={view.start}
              pick={(start) => change({ start }, 'Change the date')}
            />
          )}
          {!isDated ? null : (
            <FieldChoice
              icon="calendar"
              says={say('Ends')}
              fields={fields.filter(isDay)}
              value={view.end}
              none={say('One day')}
              pick={(end) => change({ end }, 'Change the end')}
            />
          )}
          {isChart ? null : (
            <PopupPress icon="color" says={say('Color')} on={view.colorBy !== undefined} wide>
              {() => (
                <ColorMenu
                  base={base}
                  table={table}
                  view={view}
                  change={(colorBy) => change({ colorBy }, 'Change the colors')}
                />
              )}
            </PopupPress>
          )}
          <ViewSetup base={base} table={table} view={view} change={change} />
          {isDated || isChart ? null : (
            <PopupPress
              icon="settings"
              says={hidden === 0 ? say('Fields') : say('Fields ({count} hidden)', { count: hidden })}
              on={hidden > 0}
            >
              {() => (
                <div className="at-menu at-ticks">
                  {fieldsIn(table, view).map((field) => (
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
      {exchange}
      {more}
      <span className="ao-spread" />
      <input
        type="search"
        className="ao-input at-search"
        aria-label={say('Search this table')}
        placeholder={say('Search')}
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          findNext?.(event.shiftKey ? -1 : 1)
        }}
      />
    </div>
  )
}
function Sorts({
  table,
  sorts,
  change,
  says = say('Sort by'),
  most = 10,
}: {
  readonly table: Table
  readonly sorts: readonly Sort[]
  readonly change: (sorts: readonly Sort[]) => void
  readonly says?: string
  readonly most?: number
}): ReactNode {
  const free = fieldsOf(table).filter(({ id }) => !sorts.some(({ field }) => field === id))
  return (
    <div className="at-rules">
      {sorts.map((sort, at) => (
        <div key={sort.field} className="ao-row">
          <span className="at-cut">{table.fields[sort.field]?.name}</span>
          <Press
            icon={sort.down ? 'down' : 'up'}
            says={sort.down ? say('Largest first') : say('Smallest first')}
            onPress={() => change(sorts.map((one, index) => (index === at ? { ...one, down: !one.down } : one)))}
          />
          <IconPress
            icon="close"
            says={say('Remove')}
            onPress={() => change(sorts.filter((_, index) => index !== at))}
          />
        </div>
      ))}
      {sorts.length >= most ? null : (
        <select
          className="ao-input"
          aria-label={sorts.length === 0 ? says : say('{first}, then by', { first: says })}
          value=""
          onChange={(event) => change([...sorts, { field: event.currentTarget.value, down: false }])}
        >
          <option value="">{sorts.length === 0 ? says : say('Then by')}</option>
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
function FieldChoice({
  icon,
  says,
  fields,
  value,
  none,
  pick,
}: {
  readonly icon: 'kanban' | 'calendar' | 'gallery' | 'group'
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
