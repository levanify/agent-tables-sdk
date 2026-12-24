import {
  afterStep,
  type Base,
  inOrder,
  nameField,
  type Scope,
  type Step,
  sourceOf,
  stepLevels,
  type Table,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { IconPress } from '../../controls/press.tsx'
import { type BaseHost, newId, type Secrets } from '../../host.ts'
import type { Resource } from '../../resource.ts'
import { say } from '../../words/say.ts'
import { Rules } from '../dialogs/rules.tsx'
import { Text } from './form.tsx'
import { AppEditor } from './workflow-app.tsx'
import { EmailEditor } from './workflow-email.tsx'
import { MixedText, type StepNames } from './workflow-mixed.tsx'
import { ScriptEditor } from './workflow-script.tsx'
import { SendEditor } from './workflow-send.tsx'
import { WritesEditor } from './workflow-writes.tsx'

const titles = (): Readonly<Record<Step['kind'], string>> => ({
  set: say('Change the record'),
  add: say('Add a record'),
  find: say('Find records'),
  change: say('Change found or linked records'),
  delete: say('Delete records'),
  comment: say('Comment on records'),
  send: say('Send to an address'),
  email: say('Send an email'),
  app: say('Use Slack, Jira or another service'),
  script: say('Run a script'),
  if: say('If'),
  repeat: say('Repeat for each record'),
})
const plainKinds = ['set', 'add', 'find', 'change', 'delete', 'comment', 'send', 'email', 'app', 'script'] as const
/** What people call the records of each step: "found in step 2". */
export function namesOf(base: Base, steps: readonly Step[], within = ''): StepNames {
  return new Map(
    steps.flatMap((step, at): readonly (readonly [string, string])[] => {
      const number = `${within}${at + 1}`
      if (step.kind === 'if')
        return [...namesOf(base, step.yes, `${number}.`), ...namesOf(base, step.no, `${number}.no `)]
      if (step.kind === 'repeat') return [...namesOf(base, step.steps, `${number}.`)]
      if (step.kind === 'script') return [[step.id, say('the output of step {number}', { number })]]
      if (step.id === undefined || (step.kind !== 'find' && step.kind !== 'add')) return []
      const table = base.tables[step.table]?.name ?? say('a deleted table')
      return [
        [
          step.id,
          step.kind === 'find'
            ? say('{table} found in step {number}', { table, number })
            : say('{table} added in step {number}', { table, number }),
        ],
      ]
    }),
  )
}
function newStep(kind: Step['kind'], base: Base, scope: Scope): Step | undefined {
  const id = `s_${newId()}`,
    tables = inOrder(base.tables),
    found = [...scope.steps.keys()].at(-1),
    // Without a record of its own, a step is about what was found last.
    about = scope.table === undefined && found !== undefined ? { of: found } : {}
  const other = tables.find((table) => table.id !== scope.table?.id) ?? tables[0]
  if (other === undefined) return undefined
  switch (kind) {
    case 'set':
      return { id, kind, values: {} }
    case 'add':
      return { id, kind, table: other.id, values: {} }
    case 'find':
      return { id, kind, table: other.id, sorts: [], limit: 100 }
    case 'change':
      return { id, kind, ...(found === undefined ? {} : { of: found }), values: {} }
    case 'delete':
      return { id, kind, ...(found === undefined ? {} : { of: found }) }
    case 'comment': {
      const table = sourceOf(scope, about.of),
        name = table === undefined ? undefined : nameField(table)?.id
      return {
        id,
        kind,
        ...about,
        text: name === undefined ? 'Look at this' : `Look at {${about.of === undefined ? '' : `${about.of}.`}${name}}`,
      }
    }
    case 'send':
      return { id, kind, url: 'https://' }
    case 'email':
      return { id, kind, to: '', subject: '', text: '' }
    case 'app':
      return { id, kind, app: 'slack', connection: '', fields: {} }
    case 'script':
      return { id, kind, input: {}, code: 'output = input.value\n' }
    case 'if':
      return { id, kind, ...about, yes: [], no: [] }
    case 'repeat':
      return found === undefined ? undefined : { id, kind, of: found, steps: [] }
  }
}

interface About {
  readonly host: BaseHost
  readonly base: Base
  readonly names: StepNames
  /** What the server keeps for this base. Undefined without a server. */
  readonly kept: Resource<Secrets> | undefined
}
/** Steps in order, each with what the ones before it found. */
export function Steps({
  about,
  scope: start,
  steps,
  change,
  says,
  level = 0,
}: {
  readonly about: About
  readonly scope: Scope
  readonly steps: readonly Step[]
  readonly change: (steps: readonly Step[]) => void
  /** What these steps are, for the button that adds one. */
  readonly says: string
  /** How many steps these are inside of. */
  readonly level?: number
}): ReactNode {
  const { base } = about
  let scope = start
  const seen = steps.map((step) => {
    const before = scope
    scope = afterStep(base, scope, step)
    return { step, before }
  })
  const end = scope
  const kinds = (level < stepLevels ? ([...plainKinds, 'if', 'repeat'] as const) : plainKinds).filter(
    (kind) =>
      (kind !== 'set' || start.table !== undefined) &&
      (kind !== 'repeat' || end.steps.size > 0) &&
      ((kind !== 'change' && kind !== 'delete' && kind !== 'comment') ||
        start.table !== undefined ||
        end.steps.size > 0),
  )
  const move = (from: number, to: number) => {
    const next = steps.filter((_, index) => index !== from),
      moved = steps[from]
    if (moved !== undefined) change([...next.slice(0, to), moved, ...next.slice(to)])
  }
  return (
    <>
      {seen.map(({ step, before }, at) => (
        <section
          key={step.id ?? `${at} ${step.kind}`}
          className="at-step"
          aria-label={`${at + 1}. ${titles()[step.kind]}`}
        >
          <div className="ao-row">
            <h3>
              {at + 1}. {titles()[step.kind]}
            </h3>
            <IconPress icon="up" says={say('Move this step up')} off={at === 0} onPress={() => move(at, at - 1)} />
            <IconPress
              icon="down"
              says={say('Move this step down')}
              off={at === steps.length - 1}
              onPress={() => move(at, at + 1)}
            />
            <IconPress
              icon="close"
              says={say('Remove this step')}
              onPress={() => change(steps.filter((_, index) => index !== at))}
            />
          </div>
          <StepEditor
            about={about}
            scope={before}
            step={step}
            level={level}
            change={(next) => change(steps.map((one, index) => (index === at ? next : one)))}
          />
        </section>
      ))}
      <div>
        <PopupPress icon="plus" says={says}>
          {(close) => (
            <div className="at-menu">
              {kinds.map((kind) => (
                <MenuItem
                  key={kind}
                  says={titles()[kind]}
                  onPress={() => {
                    close()
                    const step = newStep(kind, base, end)
                    if (step !== undefined) change([...steps, step])
                  }}
                />
              ))}
            </div>
          )}
        </PopupPress>
      </div>
    </>
  )
}
function TableSelect({
  base,
  says,
  value,
  pick,
}: {
  readonly base: Base
  readonly says: string
  readonly value: string
  readonly pick: (table: string) => void
}): ReactNode {
  return (
    <label className="ao-field">
      {says}
      <select className="ao-input" value={value} onChange={(event) => pick(event.currentTarget.value)}>
        {base.tables[value] === undefined ? <option value={value}>{say('A deleted table')}</option> : null}
        {inOrder(base.tables).map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
/** Which records a step is about: the one that set it off, or those of an earlier step. */
function SourceSelect({
  says,
  scope,
  names,
  value,
  pick,
  nobody,
}: {
  readonly says: string
  readonly scope: Scope
  readonly names: StepNames
  readonly value: string | undefined
  readonly pick: (of: string | undefined) => void
  /** Offered where a step can do without records. */
  readonly nobody?: string
}): ReactNode {
  const isKnown = value === undefined ? scope.table !== undefined || nobody !== undefined : scope.steps.has(value)
  return (
    <label className="ao-field">
      {says}
      <select
        className="ao-input"
        value={value ?? ''}
        onChange={(event) => pick(event.currentTarget.value === '' ? undefined : event.currentTarget.value)}
      >
        {isKnown ? null : <option value={value ?? ''}>{say('Choose a step')}</option>}
        {scope.table === undefined ? (
          nobody === undefined ? null : (
            <option value="">{nobody}</option>
          )
        ) : (
          <option value="">{say('the record that set this off')}</option>
        )}
        {[...scope.steps.keys()].map((id) => (
          <option key={id} value={id}>
            {names.get(id)}
          </option>
        ))}
      </select>
    </label>
  )
}
function StepEditor({
  about,
  scope,
  step,
  level,
  change,
}: {
  readonly about: About
  readonly scope: Scope
  readonly step: Step
  readonly level: number
  readonly change: (step: Step) => void
}): ReactNode {
  const { host, base, names, kept } = about,
    shared = { scope, names }
  switch (step.kind) {
    case 'set':
      return (
        <WritesEditor
          {...shared}
          target={scope.table}
          values={step.values}
          change={(values) => change({ ...step, values })}
        />
      )
    case 'add':
      return (
        <>
          <TableSelect
            base={base}
            says={say('to')}
            value={step.table}
            pick={(table) => change({ ...step, table, values: {} })}
          />
          <WritesEditor
            {...shared}
            target={base.tables[step.table]}
            values={step.values}
            change={(values) => change({ ...step, values })}
          />
        </>
      )
    case 'find': {
      const table = base.tables[step.table]
      const { equals = {}, sorts, limit } = step
      return (
        <>
          <TableSelect
            base={base}
            says={say('in')}
            value={step.table}
            pick={(next) => {
              const { filter: _filter, equals: _equals, ...rest } = step
              change({ ...rest, table: next, sorts: [] })
            }}
          />
          {table === undefined ? null : (
            <>
              <div className="ao-field">
                {say('that pass these rules')}
                <Rules
                  base={base}
                  table={table}
                  filter={step.filter}
                  change={(filter) => change({ ...step, filter })}
                />
              </div>
              <div className="ao-field">
                {say('and hold the same as the trigger or an earlier step')}
                <WritesEditor
                  {...shared}
                  target={table}
                  values={equals}
                  change={(next) => change({ ...step, equals: next })}
                  addSays={say('Compare a field')}
                />
              </div>
              <FindOrder table={table} sorts={sorts} change={(next) => change({ ...step, sorts: next })} />
            </>
          )}
          <Text
            says={say('At most, up to 1,000')}
            value={String(limit)}
            save={(text) => change({ ...step, limit: Math.min(1_000, Math.max(1, Math.round(Number(text)) || 100)) })}
          />
        </>
      )
    }
    case 'change': {
      const source = sourceOf(scope, step.of),
        link = step.link === undefined ? undefined : source?.fields[step.link],
        { link: _link, ...rest } = step
      return (
        <>
          <SourceSelect
            {...shared}
            says={say('These records')}
            value={step.of}
            pick={(of) => {
              const { of: _of, ...own } = rest
              change({ ...own, ...(of === undefined ? {} : { of }), values: {} })
            }}
          />
          {source === undefined ? null : (
            <label className="ao-field">
              {say('or records they link to')}
              <select
                className="ao-input"
                value={step.link ?? ''}
                onChange={(event) => {
                  const next = event.currentTarget.value
                  change({ ...rest, ...(next === '' ? {} : { link: next }), values: {} })
                }}
              >
                <option value="">{say('the records themselves')}</option>
                {inOrder(source.fields)
                  .filter(({ kind }) => kind === 'link')
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {say('those in {name}', { name })}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <WritesEditor
            {...shared}
            target={step.link === undefined ? source : link?.kind === 'link' ? base.tables[link.table] : undefined}
            values={step.values}
            change={(values) => change({ ...step, values })}
          />
        </>
      )
    }
    case 'delete':
      return (
        <SourceSelect {...shared} says={say('These records')} value={step.of} pick={(of) => change(withOf(step, of))} />
      )
    case 'comment':
      return (
        <>
          <SourceSelect {...shared} says={say('Comment on')} value={step.of} pick={(of) => change(withOf(step, of))} />
          <MixedText
            {...shared}
            says={say('Comment')}
            rows={2}
            value={step.text}
            save={(text) => change({ ...step, text })}
          />
        </>
      )
    case 'send':
      return <SendEditor host={host} {...shared} step={step} change={change} />
    case 'email':
      return <EmailEditor canMail={host.canMail === true} {...shared} step={step} change={change} />
    case 'app':
      return kept === undefined ? (
        <p className="ao-wrong">{say('This needs a server that keeps connections.')}</p>
      ) : (
        <AppEditor host={host} kept={kept} {...shared} step={step} change={change} />
      )
    case 'script':
      return <ScriptEditor {...shared} step={step} change={change} />
    case 'if':
      return <IfEditor about={about} scope={scope} step={step} level={level} change={change} />
    case 'repeat':
      return (
        <>
          <SourceSelect
            says={say('For each of')}
            scope={{ ...scope, table: undefined }}
            names={names}
            value={step.of}
            pick={(of) => of !== undefined && change({ ...step, of })}
          />
          <p className="ao-quiet">{say('Inside, the values of that step are those of one record at a time.')}</p>
          <div className="at-inside">
            <Steps
              about={about}
              scope={scope}
              steps={step.steps}
              change={(steps) => change({ ...step, steps })}
              says={say('Add a step to repeat')}
              level={level + 1}
            />
          </div>
        </>
      )
  }
}
function withOf<One extends Step & { readonly of?: string | undefined }>(step: One, of: string | undefined): One {
  const { of: _of, ...rest } = step
  return (of === undefined ? rest : { ...rest, of }) as One
}
function FindOrder({
  table,
  sorts,
  change,
}: {
  readonly table: Table
  readonly sorts: (Step & { readonly kind: 'find' })['sorts']
  readonly change: (sorts: (Step & { readonly kind: 'find' })['sorts']) => void
}): ReactNode {
  const [first] = sorts
  return (
    <div className="ao-pair">
      <label className="ao-field">
        {say('First by')}
        <select
          className="ao-input"
          value={first?.field ?? ''}
          onChange={(event) =>
            change(
              event.currentTarget.value === ''
                ? []
                : [{ field: event.currentTarget.value, down: first?.down ?? false }],
            )
          }
        >
          <option value="">{say('the order of the table')}</option>
          {inOrder(table.fields).map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {first === undefined ? null : (
        <label className="at-tick">
          <input
            type="checkbox"
            checked={first.down}
            onChange={(event) => change([{ ...first, down: event.currentTarget.checked }])}
          />
          {say('Highest or latest first')}
        </label>
      )}
    </div>
  )
}
function IfEditor({
  about,
  scope,
  step,
  level,
  change,
}: {
  readonly about: About
  readonly scope: Scope
  readonly step: Step & { readonly kind: 'if' }
  readonly level: number
  readonly change: (step: Step) => void
}): ReactNode {
  const { base, names } = about,
    table = sourceOf(scope, step.of),
    { text, is, ...rest } = step
  return (
    <>
      <SourceSelect
        says={say('Look at')}
        scope={scope}
        names={names}
        value={step.of}
        nobody={say('no record, only a text')}
        pick={(of) => {
          const { of: _of, filter: _filter, ...own } = step
          change({ ...own, ...(of === undefined ? {} : { of }) })
        }}
      />
      {table === undefined ? null : (
        <div className="ao-field">
          {step.of === undefined
            ? say('and whether it passes these rules')
            : say('and whether there is one that passes these rules')}
          <Rules base={base} table={table} filter={step.filter} change={(filter) => change({ ...step, filter })} />
        </div>
      )}
      <div className="ao-pair at-top">
        <MixedText
          says={table === undefined ? say('Whether this text') : say('And, if you like, whether this text')}
          scope={scope}
          names={names}
          value={text ?? ''}
          save={(next) => change(next === '' ? rest : { ...rest, text: next, is: is ?? '' })}
        />
        {text === undefined ? null : (
          <MixedText
            says={say('is the same as')}
            scope={scope}
            names={names}
            value={is ?? ''}
            save={(next) => change({ ...step, is: next })}
          />
        )}
      </div>
      {(['yes', 'no'] as const).map((way) => (
        <div key={way} className="at-inside" role="group" aria-label={way === 'yes' ? say('If yes') : say('If no')}>
          <h4>{way === 'yes' ? say('Then') : say('Otherwise')}</h4>
          <Steps
            about={about}
            scope={scope}
            steps={step[way]}
            change={(steps) => change({ ...step, [way]: steps })}
            says={way === 'yes' ? say('Add a step for yes') : say('Add a step for no')}
            level={level + 1}
          />
        </div>
      ))}
    </>
  )
}
