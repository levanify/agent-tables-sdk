import type { Table, View } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import type { LinkSettings, ViewLink, ViewLinks } from '../../host.ts'
import { Resource, useAction, useResource } from '../../resource.ts'

/** The day ends where the person is who chose it. */
const endOf = (day: string): string | null => (day === '' ? null : new Date(`${day}T23:59:59`).toISOString())
const dayOf = (ends: string | undefined): string => {
  if (ends === undefined) return ''
  const at = new Date(ends)
  return `${at.getFullYear()}-${`${at.getMonth() + 1}`.padStart(2, '0')}-${`${at.getDate()}`.padStart(2, '0')}`
}
const inFrame = (address: string): string =>
  `<iframe src="${address}" width="100%" height="600" style="border:0" title="Shared view"></iframe>`

/** The public links of the base, and a new one for this view. */
export function LinksDialog({
  links,
  table,
  view,
  close,
}: {
  readonly links: ViewLinks
  readonly table: Table
  readonly view: View
  readonly close: () => void
}): ReactNode {
  const [list] = useState(() => new Resource(links.list)),
    { value, error } = useResource(list),
    action = useAction()
  const run = (work: () => Promise<unknown>) =>
    void action.run(async () => {
      await work()
      await list.refresh()
    })
  const [password, setPassword] = useState(''),
    [day, setDay] = useState(''),
    [csv, setCsv] = useState(false)
  const isChart = view.kind === 'chart',
    isHere = (link: ViewLink) => link.table === table.id && link.view === view.id,
    // The ones of this view first.
    all = [...(value ?? [])].sort((a, b) => Number(isHere(b)) - Number(isHere(a)))
  return (
    <Dialog
      title={`Links to ${view.name}`}
      wide
      close={close}
      problem={action.error ?? error}
      doneSays="Make a link"
      done={() =>
        run(async () => {
          await links.add(table.id, view.id, {
            ...(password === '' ? {} : { password }),
            ...(day === '' ? {} : { ends: endOf(day) }),
            csv,
          })
          setPassword('')
          setDay('')
        })
      }
    >
      <p className="ao-quiet">
        {isChart
          ? 'Whoever has a link sees this chart, without an account, and can change nothing. Their browser draws it from the values of each record, without the names. So somebody who looks closely can read those values too.'
          : 'Whoever has a link sees the records and fields of the view, without an account, and can change nothing. Hidden fields and filtered records stay here.'}
      </p>
      <label className="ao-field">
        Password, if you want one
        <input
          className="ao-input"
          type="password"
          autoComplete="new-password"
          minLength={6}
          maxLength={200}
          value={password}
          onChange={(event) => setPassword(event.currentTarget.value)}
        />
      </label>
      <label className="ao-field">
        Last day, if it should end
        <input className="ao-input" type="date" value={day} onChange={(event) => setDay(event.currentTarget.value)} />
      </label>
      {isChart ? null : (
        <label className="at-tick">
          <input type="checkbox" checked={csv} onChange={(event) => setCsv(event.currentTarget.checked)} />
          Visitors may download it as CSV
        </label>
      )}
      {all.length === 0 ? null : <h3 className="ao-panel-title">Links in this base</h3>}
      <ul className="ao-list at-long at-view-links">
        {all.map((link) => (
          <li key={link.id}>
            <OneLink
              link={link}
              off={action.busy}
              change={(settings) => run(() => links.change(link.id, settings))}
              remove={() => run(() => links.remove(link.id))}
            />
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
function OneLink({
  link,
  off,
  change,
  remove,
}: {
  readonly link: ViewLink
  readonly off: boolean
  readonly change: (settings: LinkSettings & { readonly newAddress?: boolean }) => void
  readonly remove: () => void
}): ReactNode {
  const [password, setPassword] = useState<string>()
  return (
    <div className="ao-field" role="group" aria-label={`Link to ${link.name}`}>
      <span>{link.name}</span>
      <span className="ao-quiet">
        {[
          `Made by ${link.madeBy}`,
          link.hasPassword ? 'With a password' : 'Without a password',
          ...(link.ends === undefined
            ? []
            : [`Until ${new Date(link.ends).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`]),
        ].join(' · ')}
      </span>
      {link.problem === undefined ? null : <span className="ao-wrong">{link.problem}</span>}
      {link.address === undefined ? null : <CopyLine says="Address" value={link.address} />}
      {link.embed === undefined ? null : <CopyLine says="To show it in another site" value={inFrame(link.embed)} />}
      <span className="ao-row">
        <label className="at-tick">
          <input
            type="checkbox"
            checked={link.csv}
            disabled={off}
            onChange={(event) => change({ csv: event.currentTarget.checked })}
          />
          CSV
        </label>
        <label className="at-tick">
          Last day
          <input
            key={link.ends}
            className="ao-input"
            type="date"
            defaultValue={dayOf(link.ends)}
            disabled={off}
            onBlur={(event) => {
              const day = event.currentTarget.value
              if (day !== dayOf(link.ends)) change({ ends: endOf(day) })
            }}
          />
        </label>
        {link.hasPassword ? (
          <Press says="Remove the password" off={off} onPress={() => change({ password: null })} />
        ) : password === undefined ? (
          <Press says="Set a password" off={off} onPress={() => setPassword('')} />
        ) : (
          <>
            <input
              className="ao-input"
              type="password"
              autoComplete="new-password"
              aria-label="New password"
              maxLength={200}
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
            />
            <Press
              says="Set"
              off={off || password.length < 6}
              onPress={() => {
                change({ password })
                setPassword(undefined)
              }}
            />
          </>
        )}
        <Press says="New address" off={off} onPress={() => change({ newAddress: true })} />
        <Press says="Remove link" off={off} onPress={remove} />
      </span>
    </div>
  )
}
function CopyLine({ says, value }: { readonly says: string; readonly value: string }): ReactNode {
  const [copied, setCopied] = useState(false)
  return (
    <span className="ao-row">
      <input
        className="ao-input at-grow"
        readOnly
        aria-label={says}
        title={says}
        value={value}
        onFocus={(event) => event.currentTarget.select()}
      />
      <Press
        look="plain"
        says={copied ? 'Copied' : 'Copy'}
        onPress={() =>
          void navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            () => undefined,
          )
        }
      />
    </span>
  )
}
