import { type AppName, appNames, apps, type Scope, type Step } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, Connection, Secrets } from '../../host.ts'
import { messageOf, type Resource, useResource } from '../../resource.ts'
import { say, sayHeard } from '../../words/say.ts'
import { MixedText, type StepNames } from './workflow-mixed.tsx'

type AppStep = Step & { readonly kind: 'app' }
export function AppEditor({
  host,
  kept,
  scope,
  names,
  step,
  change,
}: {
  readonly host: BaseHost
  /** What the server keeps for this base. */
  readonly kept: Resource<Secrets>
  readonly scope: Scope
  readonly names: StepNames
  readonly step: AppStep
  readonly change: (step: AppStep) => void
}): ReactNode {
  const { value, error } = useResource(kept),
    { sendTo = [] } = host
  const app = apps[step.app],
    fitting = value?.connections.filter((one) => one.app === step.app) ?? [],
    chosen = fitting.find(({ name }) => name.toLowerCase() === step.connection.toLowerCase())
  return (
    <>
      <div className="ao-pair">
        <label className="ao-field">
          {say('Service')}
          <select
            className="ao-input"
            value={step.app}
            onChange={(event) =>
              change({ ...step, app: event.currentTarget.value as AppName, connection: '', fields: {} })
            }
          >
            {appNames.map((name) => (
              <option key={name} value={name}>
                {`${apps[name].title}: ${sayHeard(apps[name].does)}`}
              </option>
            ))}
          </select>
        </label>
        <label className="ao-field">
          {say('Connection')}
          <select
            className="ao-input"
            value={chosen?.name ?? step.connection}
            onChange={(event) => change({ ...step, connection: event.currentTarget.value })}
          >
            {chosen !== undefined ? null : step.connection === '' ? (
              <option value="">{say('Choose one')}</option>
            ) : (
              <option value={step.connection}>
                {say('{connection} (not there)', { connection: step.connection })}
              </option>
            )}
            {fitting.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      {error === undefined ? null : <p className="ao-wrong">{error}</p>}
      {chosen === undefined || sendTo.includes(chosen.host) ? null : (
        <p className="ao-wrong">
          {say('The server does not send to {host} yet. Whoever runs it can add {host} to SEND_TO.', {
            host: chosen.host,
          })}
        </p>
      )}
      {app.fields.map(({ key, name, hint, needed, isLong }) => (
        <MixedText
          key={`${step.app} ${key}`}
          says={needed === true ? sayHeard(name) : say('{name}, if you like', { name: sayHeard(name) })}
          value={step.fields[key] ?? ''}
          scope={scope}
          names={names}
          {...(isLong === true ? { rows: 3 } : {})}
          {...(hint === undefined ? {} : { hint: sayHeard(hint) })}
          save={(text) => {
            const { [key]: _old, ...rest } = step.fields
            change({ ...step, fields: text === '' ? rest : { ...rest, [key]: text } })
          }}
        />
      ))}
      <Connections
        key={step.app}
        host={host}
        kept={kept}
        app={step.app}
        fitting={fitting}
        added={(connection) => change({ ...step, connection })}
      />
    </>
  )
}
/** Connections to one service. What is secret in them is typed here and never shown again. */
function Connections({
  host: { setConnection, removeConnection },
  kept,
  app: appName,
  fitting,
  added,
}: {
  readonly host: BaseHost
  readonly kept: Resource<Secrets>
  readonly app: AppName
  readonly fitting: readonly Connection[]
  readonly added: (name: string) => void
}): ReactNode {
  const app = apps[appName],
    parts = [
      { key: 'address', says: sayHeard(app.address.name), usual: app.address.usual },
      { key: 'account', says: app.account && sayHeard(app.account) },
      { key: 'token', says: app.token && sayHeard(app.token) },
    ] as const
  const [given, setGiven] = useState<Readonly<Record<string, string>>>({}),
    [problem, setProblem] = useState<string>()
  if (setConnection === undefined || removeConnection === undefined) return null
  const name = (given['name'] ?? '').trim(),
    isWhole = parts.every((part) => part.says === undefined || 'usual' in part || (given[part.key] ?? '').trim() !== '')
  const work = (what: () => Promise<void>, done: () => void) =>
    void what().then(
      () => {
        setProblem(undefined)
        done()
        return kept.refresh()
      },
      (error: unknown) => setProblem(messageOf(error)),
    )
  const type = (key: string, says: string, isSecret: boolean, hint?: string) => (
    <label key={key} className="ao-field">
      {says}
      <input
        className="ao-input"
        type={isSecret ? 'password' : 'text'}
        autoComplete={isSecret ? 'new-password' : 'off'}
        placeholder={hint}
        value={given[key] ?? ''}
        onChange={(event) => setGiven({ ...given, [key]: event.currentTarget.value })}
      />
    </label>
  )
  return (
    <details className="at-secrets">
      <summary>{say('Connections to {title}', { title: app.title })}</summary>
      {fitting.length === 0 ? null : (
        <ul className="ao-list">
          {fitting.map((one) => (
            <li key={one.name} className="ao-row">
              <span>{say('{name}, over {host}', { name: one.name, host: one.host })}</span>
              <Press
                says={say('Remove {name}', { name: one.name })}
                onPress={() =>
                  work(
                    () => removeConnection(one.name),
                    () => undefined,
                  )
                }
              />
            </li>
          ))}
        </ul>
      )}
      <p className="ao-quiet">{sayHeard(app.how)}</p>
      {type('name', say('What to call it here'), false, say('Sales channel'))}
      {parts.map((part) =>
        part.says === undefined
          ? null
          : type(
              part.key,
              part.says,
              part.key === 'token' || (part.key === 'address' && app.token === undefined),
              'usual' in part ? part.usual : undefined,
            ),
      )}
      <p className="ao-quiet">
        {say('Nobody can read this again, not even you. The same name replaces the connection that has it.')}
      </p>
      {problem === undefined ? null : (
        <p className="ao-wrong" role="alert">
          {problem}
        </p>
      )}
      <div>
        <Press
          look="plain"
          says={say('Keep this connection')}
          off={name === '' || !isWhole}
          onPress={() =>
            work(
              () =>
                setConnection({
                  name,
                  app: appName,
                  ...Object.fromEntries(
                    parts.flatMap(({ key }) => ((given[key] ?? '').trim() === '' ? [] : [[key, given[key] ?? '']])),
                  ),
                }),
              () => {
                setGiven({})
                added(name)
              },
            )
          }
        />
      </div>
    </details>
  )
}
