import {
  type Base,
  fieldsOf,
  hasRecord,
  type Kind,
  nextAfter,
  type Schedule,
  type Table,
  type Workflow,
  weekdays,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Press } from '../../controls/press.tsx'
import type { BaseHost } from '../../host.ts'
import { say, sayWhen } from '../../words/say.ts'
import { Rules } from '../dialogs/rules.tsx'
import { ZoneChoice, zoneHere } from '../zone-choice.tsx'
import { Text } from './form.tsx'

const whens = (): Readonly<Record<Workflow['when'], string>> => ({
  added: say('a record is added'),
  changed: say('a record is changed'),
  matches: say('a record comes to match the rules'),
  submitted: say('somebody sends a form'),
  commented: say('somebody comments on a record'),
  pressed: say('somebody runs it by hand'),
  schedule: say('it is time, on a schedule'),
  webhook: say('another program calls an address'),
})
/** Fields that never change, change with every change, or follow records of another table. */
const notWatched: readonly Kind[] = [
  'rollup',
  'lookup',
  'match',
  'counter',
  'madeAt',
  'madeBy',
  'changedAt',
  'changedBy',
]
/** What sets a workflow off. */
export function Trigger({
  host,
  base,
  table,
  draft,
  saved,
  change,
}: {
  readonly host: BaseHost
  readonly base: Base
  readonly table: Table
  readonly draft: Workflow
  readonly saved: Workflow
  readonly change: (parts: Partial<Workflow>) => void
}): ReactNode {
  const { when, filter, fields = [], schedule } = draft
  return (
    <section className="at-step">
      <h3>{say('When')}</h3>
      <label className="ao-field">
        {hasRecord(when) ? say('In {name}', { name: table.name }) : say('It starts when')}
        <select
          className="ao-input"
          value={when}
          onChange={(event) => {
            const next = event.currentTarget.value as Workflow['when']
            change({ when: next, ...(next === 'schedule' && schedule === undefined ? { schedule: daily() } : {}) })
          }}
        >
          {Object.entries(whens()).map(([key, says]) => (
            <option key={key} value={key}>
              {says}
            </option>
          ))}
        </select>
      </label>
      {when !== 'changed' ? null : (
        <fieldset className="at-ticks at-fields">
          <legend>{say('Only when one of these fields changes. With none, any field counts.')}</legend>
          {fieldsOf(table)
            .filter(({ kind }) => !notWatched.includes(kind))
            .map(({ id, name }) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={fields.includes(id)}
                  onChange={(event) =>
                    change({
                      fields: event.currentTarget.checked ? [...fields, id] : fields.filter((one) => one !== id),
                    })
                  }
                />
                {name}
              </label>
            ))}
        </fieldset>
      )}
      {when === 'schedule' && schedule !== undefined ? (
        <ScheduleEditor schedule={schedule} change={(next) => change({ schedule: next })} />
      ) : null}
      {when === 'webhook' ? <Address host={host} workflow={saved} /> : null}
      {!hasRecord(when) ? null : (
        <div className="ao-field">
          {when === 'matches' ? say('The rules') : say('and it passes these rules')}
          <Rules base={base} table={table} filter={filter} change={(next) => change({ filter: next })} />
        </div>
      )}
    </section>
  )
}

const daily = (): Schedule => ({ every: 'day', at: '09:00', zone: zoneHere() })
const everies = (): Readonly<Record<Schedule['every'], string>> => ({
  minutes: say('every few minutes'),
  hour: say('every hour'),
  day: say('every day'),
  week: say('every week'),
  month: say('every month'),
  once: 'once',
})
const dayNames = (): Readonly<Record<(typeof weekdays)[number], string>> => ({
  mon: say('Monday'),
  tue: say('Tuesday'),
  wed: say('Wednesday'),
  thu: say('Thursday'),
  fri: say('Friday'),
  sat: say('Saturday'),
  sun: say('Sunday'),
})
/** The same time on another plan. */
function startOf(every: Schedule['every'], old: Schedule): Schedule {
  const zone = 'zone' in old ? old.zone : zoneHere(),
    at = 'at' in old ? old.at : '09:00'
  switch (every) {
    case 'minutes':
      return { every, minutes: 30 }
    case 'hour':
      return { every, minute: 0, zone }
    case 'day':
      return { every, at, zone }
    case 'week':
      return { every, on: ['mon'], at, zone }
    case 'month':
      return { every, day: 1, at, zone }
    case 'once':
      return { every, date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), at, zone }
  }
}
const whole = (text: string, least: number, most: number): number =>
  Math.min(most, Math.max(least, Math.round(Number(text)) || least))
function ScheduleEditor({
  schedule,
  change,
}: {
  readonly schedule: Schedule
  readonly change: (schedule: Schedule) => void
}): ReactNode {
  const next = nextAfter(schedule, Date.now())
  return (
    <>
      <div className="ao-pair">
        <label className="ao-field">
          {say('How often')}
          <select
            className="ao-input"
            value={schedule.every}
            onChange={(event) => change(startOf(event.currentTarget.value as Schedule['every'], schedule))}
          >
            {Object.entries(everies()).map(([key, says]) => (
              <option key={key} value={key}>
                {says}
              </option>
            ))}
          </select>
        </label>
        {schedule.every === 'minutes' ? (
          <Text
            says={say('Minutes in between, at least 15')}
            value={String(schedule.minutes)}
            save={(text) => change({ ...schedule, minutes: whole(text, 15, 1_440) })}
          />
        ) : schedule.every === 'hour' ? (
          <Text
            says={say('Minutes past the hour')}
            value={String(schedule.minute)}
            save={(text) => change({ ...schedule, minute: whole(text, 0, 59) })}
          />
        ) : (
          <label className="ao-field">
            {say('At')}
            <input
              type="time"
              className="ao-input"
              value={schedule.at}
              onChange={(event) => {
                if (event.currentTarget.value !== '') change({ ...schedule, at: event.currentTarget.value.slice(0, 5) })
              }}
            />
          </label>
        )}
        {schedule.every === 'month' ? (
          <label className="ao-field">
            {say('On day')}
            <select
              className="ao-input"
              value={schedule.day}
              onChange={(event) => change({ ...schedule, day: Number(event.currentTarget.value) })}
            >
              {Array.from({ length: 31 }, (_, at) => at + 1).map((day) => (
                <option key={day} value={day}>
                  {day === 31 ? say('the last day') : day}
                </option>
              ))}
            </select>
          </label>
        ) : schedule.every === 'once' ? (
          <label className="ao-field">
            {say('On the day')}
            <input
              type="date"
              className="ao-input"
              value={schedule.date}
              onChange={(event) => {
                if (event.currentTarget.value !== '') change({ ...schedule, date: event.currentTarget.value })
              }}
            />
          </label>
        ) : null}
        {schedule.every === 'minutes' ? null : (
          <ZoneChoice value={schedule.zone} change={(zone) => change({ ...schedule, zone })} />
        )}
      </div>
      {schedule.every !== 'week' ? null : (
        <div className="at-ticks at-fields" role="group" aria-label={say('On these days')}>
          {weekdays.map((day) => (
            <label key={day}>
              <input
                type="checkbox"
                checked={schedule.on.includes(day)}
                // One day has to stay.
                disabled={schedule.on.length === 1 && schedule.on.includes(day)}
                onChange={(event) => {
                  const isOn = event.currentTarget.checked
                  change({
                    ...schedule,
                    on: weekdays.filter((one) => (one === day ? isOn : schedule.on.includes(one))),
                  })
                }}
              />
              {dayNames()[day]}
            </label>
          ))}
        </div>
      )}
      <p className="ao-quiet">
        {next === undefined
          ? say('That time has passed.')
          : say('Next on {when}, your time.', {
              when: sayWhen(new Date(next).toISOString(), { dateStyle: 'full', timeStyle: 'short' }),
            })}
      </p>
    </>
  )
}
/** The address of a webhook. It has a secret in it, so it is shown only when it is made. */
function Address({ host, workflow }: { readonly host: BaseHost; readonly workflow: Workflow }): ReactNode {
  const [address, setAddress] = useState<string>(),
    [copied, setCopied] = useState(false),
    { makeWebhook } = host
  if (makeWebhook === undefined) return <p className="ao-quiet">{say('This needs a server.')}</p>
  if (workflow.when !== 'webhook')
    return <p className="ao-quiet">{say('Save this first. Then you can make its address.')}</p>
  const make = () =>
    void makeWebhook(workflow.id).then(
      (made) => {
        setAddress(made)
        setCopied(false)
      },
      (error: unknown) => host.say(error instanceof Error ? error.message : say('The address could not be made')),
    )
  return (
    <>
      <p className="ao-quiet">
        {say(
          'Other programs send JSON to its address with POST. Whoever has the address can do that. A new address replaces the one before.',
        )}
      </p>
      {address === undefined ? (
        <div>
          <Press look="plain" says={say('Make a new address')} onPress={make} />
        </div>
      ) : (
        <label className="ao-field">
          <b>{say('Copy this now. It is not shown again.')}</b>
          <span className="ao-row">
            <input
              className="ao-input ao-spread"
              readOnly
              value={address}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Press
              look="plain"
              says={copied ? say('Copied') : say('Copy')}
              onPress={() =>
                void navigator.clipboard.writeText(address).then(
                  () => setCopied(true),
                  () => undefined,
                )
              }
            />
          </span>
        </label>
      )}
    </>
  )
}
