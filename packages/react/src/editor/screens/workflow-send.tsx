import { methods, type PlainStep, type Scope } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import type { BaseHost, Secrets } from '../../host.ts'
import { Text } from './form.tsx'
import { MixedText, type StepNames } from './workflow-mixed.tsx'

type Send = Extract<PlainStep, { readonly kind: 'send' }>
export function SendEditor({
  host,
  scope,
  names,
  step,
  change,
}: {
  readonly host: BaseHost
  readonly scope: Scope
  readonly names: StepNames
  readonly step: Send
  readonly change: (step: Send) => void
}): ReactNode {
  const { sendTo = [] } = host,
    { url, method = 'POST', headers = {}, body = '' } = step
  const to = URL.canParse(url) ? new URL(url).host : ''
  const setHeaders = (next: Readonly<Record<string, string>>) => change({ ...step, headers: next })
  const rename = (old: string, name: string) =>
    setHeaders(Object.fromEntries(Object.entries(headers).map(([key, value]) => [key === old ? name : key, value])))
  return (
    <>
      <label className="ao-field">
        How
        <select
          className="ao-input"
          value={method}
          onChange={(event) => change({ ...step, method: event.currentTarget.value as (typeof methods)[number] })}
        >
          {methods.map((one) => (
            <option key={one}>{one}</option>
          ))}
        </select>
      </label>
      <MixedText
        says="Address"
        value={url}
        scope={scope}
        names={names}
        save={(next) => change({ ...step, url: next.trim() })}
      />
      <p className="ao-quiet">
        The server sends to {sendTo.length === 0 ? 'no hosts yet' : sendTo.join(', ')}.
        {to === '' || sendTo.includes(to) ? null : ` Whoever runs it can allow ${to} with SEND_TO.`}
      </p>
      {method === 'GET' ? null : (
        <MixedText
          says="What to send, as JSON"
          rows={4}
          value={body}
          scope={scope}
          names={names}
          hint={'Leave this empty to send the whole record, or write {"name": "{Name}"}'}
          save={(next) => {
            const { body: _body, ...rest } = step
            change(next.trim() === '' ? rest : { ...rest, body: next })
          }}
        />
      )}
      {Object.entries(headers).map(([name, value], at) => {
        const { [name]: _gone, ...rest } = headers
        return (
          <div key={`${at} ${name}`} className="at-header-row">
            <Text says="Header" value={name} save={(next) => next !== '' && rename(name, next)} />
            <MixedText
              says={`Value of ${name}`}
              value={value}
              scope={scope}
              names={names}
              save={(next) => setHeaders({ ...headers, [name]: next })}
            />
            <IconPress icon="close" says={`Remove the header ${name}`} onPress={() => setHeaders(rest)} />
          </div>
        )
      })}
      <div>
        <Press
          icon="plus"
          says="Add a header that everybody here can see"
          onPress={() => {
            let name = 'X-Header'
            for (let count = 2; headers[name] !== undefined; count++) name = `X-Header-${count}`
            setHeaders({ ...headers, [name]: '' })
          }}
        />
      </div>
      {host.setSecret === undefined || !sendTo.includes(to) ? null : <SecretHeaders key={to} host={host} to={to} />}
    </>
  )
}
/** Headers with a key or password. They belong to a host, not to the base, and are never shown again. */
function SecretHeaders({ host, to }: { readonly host: BaseHost; readonly to: string }): ReactNode {
  const [kept, setKept] = useState<Secrets['headers']>(),
    [name, setName] = useState('Authorization'),
    [value, setValue] = useState('')
  const { setSecret, secrets } = host
  if (setSecret === undefined || secrets === undefined) return null
  const work = (what: () => Promise<void>) =>
    void what()
      .then(secrets)
      .then(
        ({ headers }) => {
          setKept(headers.filter((one) => one.host === to))
          setValue('')
        },
        (error: unknown) => host.say(error instanceof Error ? error.message : 'That did not work'),
      )
  return (
    <details
      className="at-secrets"
      onToggle={(event) => {
        if (event.currentTarget.open && kept === undefined) work(async () => undefined)
      }}
    >
      <summary>Keys and passwords for {to}</summary>
      <p className="ao-quiet">
        These go along with everything this base sends to {to}. Nobody can read them again, not even you.
      </p>
      {kept === undefined || kept.length === 0 ? null : (
        <ul className="ao-list">
          {kept.map((one) => (
            <li key={one.name} className="ao-row">
              <span>{one.name}</span>
              <Press says={`Remove ${one.name}`} onPress={() => work(() => setSecret(to, one.name, null))} />
            </li>
          ))}
        </ul>
      )}
      <div className="at-header-row">
        <label className="ao-field">
          Header
          <input className="ao-input" value={name} onChange={(event) => setName(event.currentTarget.value)} />
        </label>
        <label className="ao-field">
          Value
          <input
            type="password"
            autoComplete="new-password"
            className="ao-input"
            placeholder="Bearer …"
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        </label>
        <Press
          look="plain"
          says="Keep"
          off={name.trim() === '' || value.trim() === ''}
          onPress={() => work(() => setSecret(to, name.trim(), value.trim()))}
        />
      </div>
    </details>
  )
}
