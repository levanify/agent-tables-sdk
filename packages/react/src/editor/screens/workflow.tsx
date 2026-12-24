import { atLeast, hasRecord, type RawEdit, scopeOf, type Workflow } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { mayBuildIn } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, BaseView } from '../../host.ts'
import { Resource } from '../../resource.ts'
import { say } from '../../words/say.ts'
import { Text } from './form.tsx'
import { ChangeHooks } from './workflow-hooks.tsx'
import { Runs } from './workflow-runs.tsx'
import { namesOf, Steps } from './workflow-steps.tsx'
import { Trigger } from './workflow-trigger.tsx'
import { RunByHand, TryIt } from './workflow-try.tsx'

export function WorkflowScreen({
  host,
  act,
  now,
  workflow,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly workflow: Workflow
}): ReactNode {
  const { base, role } = now
  const [draft, setDraft] = useState(workflow),
    [was, setWas] = useState(workflow),
    [kept] = useState(() => (host.secrets === undefined ? undefined : new Resource(host.secrets)))
  // Somebody else changed it. Their version wins over a draft that is not saved.
  if (was !== workflow) {
    setWas(workflow)
    setDraft(workflow)
  }
  const table = base.tables[draft.table],
    mayEdit = atLeast(role, 'editor')
  if (table === undefined) return <p className="ao-empty">{say('The table of this workflow is gone.')}</p>
  const change = (parts: Partial<Workflow>) => setDraft({ ...draft, ...parts })
  const { name, when, filter, fields, schedule, steps, on } = draft,
    isSaved = draft === workflow
  // Only what goes with the trigger. The rest of the draft is there again if somebody goes back.
  const saving: RawEdit = {
    edit: 'changeWorkflow',
    workflow: workflow.id,
    name,
    on,
    when,
    filter: hasRecord(when) ? (filter ?? null) : null,
    fields: when === 'changed' ? (fields ?? null) : null,
    schedule: when === 'schedule' ? (schedule ?? null) : null,
    steps,
  }
  return (
    <div className="at-scroll">
      <div className="at-workflow">
        <fieldset className="at-workflow-parts" disabled={!mayBuildIn(now)}>
          <div className="ao-row">
            <span className="ao-said" data-kind={workflow.on ? 'good' : undefined}>
              {workflow.on ? say('On') : say('Off')}
            </span>
            <Press
              look="plain"
              says={workflow.on ? say('Turn off') : say('Turn on')}
              onPress={() =>
                act(
                  [{ edit: 'changeWorkflow', workflow: workflow.id, on: !workflow.on }],
                  workflow.on ? 'Turn a workflow off' : 'Turn a workflow on',
                )
              }
            />
            <Press
              look="main"
              says={say('Save')}
              off={isSaved}
              onPress={() => act([saving], `Change the workflow ${name}`)}
            />
          </div>
          <Text says={say('Name')} value={name} save={(next) => next !== '' && change({ name: next })} />
          <Trigger host={host} base={base} table={table} draft={draft} saved={workflow} change={change} />
          <Steps
            about={{ host, base, names: namesOf(base, steps), kept }}
            scope={scopeOf(base, draft)}
            steps={steps}
            change={(next) => change({ steps: next })}
            says={say('Add a step')}
          />
        </fieldset>
        {workflow.when === 'pressed' && mayEdit ? (
          <RunByHand host={host} now={now} table={table} workflow={workflow} isSaved={isSaved} />
        ) : null}
        <TryIt host={host} now={now} table={table} draft={draft} saving={isSaved ? undefined : saving} />
        <Runs key={workflow.id} host={host} workflow={workflow.id} />
        <ChangeHooks host={host} mayEdit={mayBuildIn(now)} />
      </div>
    </div>
  )
}
