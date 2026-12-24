import {
  atLeast,
  type Base,
  type Field,
  fieldsOf,
  inOrder,
  isWorkedOut,
  type Step,
  type Table,
  type Value,
  type Workflow,
  type Written,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { type Act, ValueInput } from '../../cells/input.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import type { BaseHost, BaseView, Run } from '../../host.ts'
import { Rules } from '../dialogs/rules.tsx'
import { Text } from './form.tsx'

const whens: Readonly<Record<Workflow['when'], string>> = {
  added: 'a record is added',
  matches: 'a record comes to match the rules',
  submitted: 'somebody sends a form',
}
export function WorkflowScreen({
  host,
  act,
  now: { base, role },
  workflow,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly workflow: Workflow
}): ReactNode {
  const [draft, setDraft] = useState(workflow),
    [was, setWas] = useState(workflow)
  // Somebody else changed it. Their version wins over a draft that is not saved.
  if (was !== workflow) {
    setWas(workflow)
    setDraft(workflow)
  }
  const table = base.tables[draft.table],
    mayEdit = atLeast(role, 'editor')
  if (table === undefined) return <p className="ao-empty">The table of this workflow is gone.</p>
  const change = (parts: Partial<Workflow>) => setDraft({ ...draft, ...parts })
  const { name, when, filter, steps, on } = draft
  const save = () =>
    act(
      [{ edit: 'changeWorkflow', workflow: workflow.id, name, on, when, filter: filter ?? null, steps }],
      `Change the workflow ${name}`,
    )
  const setStep = (at: number, next: Step) => change({ steps: steps.map((one, index) => (index === at ? next : one)) })
  return (
    <div className="at-scroll">
      <fieldset className="at-workflow" disabled={!mayEdit}>
        <div className="ao-row">
          <span className="ao-said" data-kind={workflow.on ? 'good' : undefined}>
            {workflow.on ? 'On' : 'Off'}
          </span>
          <Press
            look="plain"
            says={workflow.on ? 'Turn off' : 'Turn on'}
            onPress={() =>
              act(
                [{ edit: 'changeWorkflow', workflow: workflow.id, on: !workflow.on }],
                workflow.on ? 'Turn a workflow off' : 'Turn a workflow on',
              )
            }
          />
          <Press look="main" says="Save" off={draft === workflow} onPress={save} />
        </div>
        <Text says="Name" value={name} save={(next) => next !== '' && change({ name: next })} />
        <section className="at-step">
          <h3>When</h3>
          <label className="ao-field">
            In {table.name}
            <select
              className="ao-input"
              value={when}
              onChange={(event) => change({ when: event.currentTarget.value as Workflow['when'] })}
            >
              {Object.entries(whens).map(([key, says]) => (
                <option key={key} value={key}>
                  {says}
                </option>
              ))}
            </select>
          </label>
          <div className="ao-field">
            {when === 'matches' ? 'The rules' : 'and it passes these rules'}
            <Rules table={table} filter={filter} change={(next) => change({ filter: next })} />
          </div>
        </section>
        {steps.map((step, at) => (
          // Steps have no names of their own, and only change in place.
          <section key={`${at} ${step.kind}`} className="at-step">
            <div className="ao-row">
              <h3>
                {step.kind === 'set'
                  ? 'Change the record'
                  : step.kind === 'add'
                    ? 'Add a record'
                    : 'Send the record to an address'}
              </h3>
              <IconPress
                icon="close"
                says="Remove this step"
                onPress={() => change({ steps: steps.filter((_, index) => index !== at) })}
              />
            </div>
            {step.kind === 'send' ? (
              <SendStep sendTo={host.sendTo ?? []} url={step.url} change={(url) => setStep(at, { ...step, url })} />
            ) : (
              <>
                {step.kind !== 'add' ? null : (
                  <label className="ao-field">
                    to
                    <select
                      className="ao-input"
                      value={step.table}
                      onChange={(event) => setStep(at, { kind: 'add', table: event.currentTarget.value, values: {} })}
                    >
                      {inOrder(base.tables).map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <Writes
                  source={table}
                  target={step.kind === 'set' ? table : base.tables[step.table]}
                  values={step.values}
                  change={(values) => setStep(at, { ...step, values })}
                />
              </>
            )}
          </section>
        ))}
        <div className="ao-sides">
          <Press
            icon="plus"
            look="plain"
            says="Change the record"
            onPress={() => change({ steps: [...steps, { kind: 'set', values: {} }] })}
          />
          <Press
            icon="plus"
            look="plain"
            says="Add a record"
            onPress={() => change({ steps: [...steps, { kind: 'add', table: firstOther(base, table), values: {} }] })}
          />
          <Press
            icon="plus"
            look="plain"
            says="Send to an address"
            onPress={() => change({ steps: [...steps, { kind: 'send', url: 'https://' }] })}
          />
        </div>
        <Runs key={workflow.id} host={host} workflow={workflow.id} />
      </fieldset>
    </div>
  )
}
const firstOther = (base: Base, table: Table): string =>
  inOrder(base.tables).find(({ id }) => id !== table.id)?.id ?? table.id
function SendStep({
  sendTo,
  url,
  change,
}: {
  readonly sendTo: readonly string[]
  readonly url: string
  readonly change: (url: string) => void
}): ReactNode {
  const host = URL.canParse(url) ? new URL(url).host : ''
  return (
    <>
      <Text says="Address" value={url} save={change} />
      <p className="ao-quiet">
        The record goes there as JSON. The server sends to {sendTo.length === 0 ? 'no hosts yet' : sendTo.join(', ')}.
        {host === '' || sendTo.includes(host) ? null : ` Whoever runs it can allow ${host} with SEND_TO.`}
      </p>
    </>
  )
}
function Writes({
  source,
  target,
  values,
  change,
}: {
  readonly source: Table
  readonly target: Table | undefined
  readonly values: Readonly<Record<string, Written>>
  readonly change: (values: Readonly<Record<string, Written>>) => void
}): ReactNode {
  if (target === undefined) return <p className="ao-wrong">This table is gone.</p>
  const free = fieldsOf(target).filter((field) => !isWorkedOut(field) && values[field.id] === undefined)
  const startOf = (field: Field): Written =>
    field.kind === 'link' && field.table === source.id
      ? { record: true }
      : { value: field.kind === 'checkbox' ? true : '' }
  return (
    <div className="at-rules">
      {Object.entries(values).map(([id, written]) => {
        const field = target.fields[id]
        const { [id]: _gone, ...rest } = values
        const put = (next: Written) => change({ ...values, [id]: next })
        const way = 'from' in written ? written.from : 'record' in written ? ' record' : ' value'
        return field === undefined ? null : (
          <div key={id} className="at-rule">
            <span className="at-cut">{field.name}</span>
            <select
              className="ao-input"
              aria-label={`Where ${field.name} comes from`}
              value={way}
              onChange={(event) => {
                const next = event.currentTarget.value
                put(next === ' value' ? { value: '' } : next === ' record' ? { record: true } : { from: next })
              }}
            >
              {field.kind === 'link' ? null : <option value=" value">this value</option>}
              {field.kind === 'link' && field.table === source.id ? <option value=" record">that record</option> : null}
              {fieldsOf(source)
                .filter((one) => field.kind !== 'link' || (one.kind === 'link' && one.table === field.table))
                .map((one) => (
                  <option key={one.id} value={one.id}>
                    its {one.name}
                  </option>
                ))}
            </select>
            {'value' in written && field.kind !== 'link' ? (
              <ValueInput
                // "today+7" has to fit as well.
                field={field.kind === 'date' ? { id, name: field.name, order: 0, kind: 'text' } : field}
                value={written.value}
                save={(value) => put({ value: (value ?? '') as Value })}
              />
            ) : (
              <span />
            )}
            <IconPress icon="close" says="Remove" onPress={() => change(rest)} />
          </div>
        )
      })}
      {free.length === 0 ? null : (
        <select
          className="ao-input"
          aria-label="Add a field to write"
          value=""
          onChange={(event) => {
            const field = target.fields[event.currentTarget.value]
            if (field !== undefined) change({ ...values, [field.id]: startOf(field) })
          }}
        >
          <option value="">Write a field…</option>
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
function Runs({ host, workflow }: { readonly host: BaseHost; readonly workflow: string }): ReactNode {
  const [runs, setRuns] = useState<readonly Run[]>(),
    { runs: load } = host
  if (load === undefined) return null
  const show = () =>
    void load().then(
      (all) => setRuns(all.filter((run) => run.workflow === workflow)),
      (error: unknown) => host.say(error instanceof Error ? error.message : 'The runs could not be read'),
    )
  return (
    <section className="at-step">
      <div className="ao-row">
        <h3>What it did</h3>
        <Press says={runs === undefined ? 'Show' : 'Refresh'} onPress={show} />
      </div>
      {runs === undefined ? null : runs.length === 0 ? (
        <p className="ao-quiet">It has not run yet.</p>
      ) : (
        <ul className="ao-list at-runs">
          {runs.map(({ at, records, problem }, index) => (
            <li key={`${at} ${index}`}>
              <span>{new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}</span>
              <span className="ao-said" data-kind={problem === null ? 'good' : 'bad'}>
                {problem ?? `Done for ${records} ${records === 1 ? 'record' : 'records'}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
