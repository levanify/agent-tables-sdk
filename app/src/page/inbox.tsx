import {
  type Inbox,
  type InboxItem,
  type InboxKind,
  type InboxSettings,
  inbox,
  inboxKinds,
  inboxText,
} from '@agent-tables/engine'
import { IconPress, PopupPress, Press } from '@agent-tables/react'
import { type ReactNode, useState } from 'react'
import { useAction, Wrong, when } from './parts.tsx'
import { Resource, useResource } from './resource.ts'
import { ask, nothing, toldAbout } from './server.ts'

const everyMinute = 60_000
let kept: { readonly me: string; readonly told: Resource<Inbox> } | undefined
/** One for each person, so that somebody who signs in here next never sees what this one was told. */
function inboxOf(me: string): Resource<Inbox> {
  if (kept?.me !== me) kept = { me, told: new Resource(() => ask('GET', '/api/inbox', inbox), everyMinute) }
  return kept.told
}
/** Reads the notifications again at once, because the server says that there is something new. */
export const hearInbox = (): void => void kept?.told.refresh()

/** What this person was told, with how much of it is unread. */
export function Bell({ me }: { readonly me: string }): ReactNode {
  const told = inboxOf(me),
    { value, error } = useResource(told),
    unread = value?.unread ?? 0
  return (
    <span className="aw-bell">
      <PopupPress
        icon="bell"
        says="Notifications"
        label={unread === 0 ? 'Notifications' : `Notifications, ${unread} unread`}
        shown={false}
        wide
      >
        {(close) => <Told told={told} value={value} error={error} close={close} />}
      </PopupPress>
      {unread === 0 ? null : (
        <span className="aw-count" aria-hidden="true">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </span>
  )
}
export function Told({
  told,
  value,
  error,
  close,
}: {
  readonly told: Pick<Resource<Inbox>, 'refresh'>
  readonly value: Inbox | undefined
  readonly error: string | undefined
  readonly close: () => void
}): ReactNode {
  const [isSetting, setSetting] = useState(false),
    [older, setOlder] = useState<Inbox>()
  const action = useAction()
  const first = value?.items ?? [],
    // Something new pushes the others back, so a line can be in both parts.
    all = [...first, ...(older?.items ?? []).filter(({ id }) => !first.some((one) => one.id === id))],
    next = older === undefined ? value?.next : older.next
  const read = (ids?: readonly string[]) =>
    action.run(async () => {
      await ask('POST', '/api/inbox/read', nothing, ids === undefined ? {} : { ids })
      setOlder(
        (before) =>
          before && {
            ...before,
            items: before.items.map((one) => (ids?.includes(one.id) === false ? one : { ...one, read: true })),
          },
      )
      await told.refresh()
    })
  return (
    <section className="aw-told">
      <header className="aw-row">
        <h2>Notifications</h2>
        <span className="ao-spread" />
        <Press says="Mark all as read" off={(value?.unread ?? 0) === 0 || action.busy} onPress={() => void read()} />
        <IconPress
          icon="settings"
          says="Settings of notifications"
          on={isSetting}
          onPress={() => setSetting(!isSetting)}
        />
      </header>
      <Wrong error={action.error ?? error} />
      {isSetting ? <Settings /> : null}
      {value !== undefined && all.length === 0 ? (
        <p className="ao-empty">
          Mentions, answers, records you are put in and changes of records you watch appear here.
        </p>
      ) : null}
      <ul className="aw-bases">
        {all.map((item) => (
          <Line
            key={item.id}
            item={item}
            open={() => {
              if (!item.read) void read([item.id])
              close()
            }}
          />
        ))}
      </ul>
      {next === undefined ? null : (
        <Press
          says="Show older"
          off={action.busy}
          onPress={() =>
            void action.run(async () => {
              const more = await ask('GET', `/api/inbox?after=${next}`, inbox)
              setOlder({ ...more, items: [...(older?.items ?? []), ...more.items] })
            })
          }
        />
      )}
    </section>
  )
}
function Line({ item, open }: { readonly item: InboxItem; readonly open: () => void }): ReactNode {
  const { base, table, record, text = '', tableName, title, at, read } = item,
    address = `#${base}/${table}/${record}`
  return (
    <li data-unread={!read}>
      <a
        href={address}
        onClick={(event) => {
          open()
          // The address stays the same when this record was opened before, and then the browser says nothing.
          const isHere = !(event.metaKey || event.ctrlKey || event.shiftKey) && location.hash === address
          if (isHere) dispatchEvent(new HashChangeEvent('hashchange'))
        }}
      >
        <b>{inboxText(item)}</b>
        {text === '' ? null : <span>{text}</span>}
        <span>
          {read ? '' : 'Unread · '}
          {tableName} in {title} · {when(at)}
        </span>
      </a>
    </li>
  )
}

const kindNames: Readonly<Record<InboxKind, string>> = {
  mention: 'Somebody mentions me',
  reply: 'Somebody answers in a thread I am in',
  comment: 'Somebody comments on a record I watch or made',
  assigned: 'Somebody puts me in a record',
  change: 'Somebody changes a record I watch',
}
function Settings(): ReactNode {
  const [settings] = useState(() => new Resource(() => ask('GET', '/api/inbox/settings', toldAbout)))
  const { value, error } = useResource(settings),
    action = useAction()
  if (value === undefined) return <Wrong error={error} />
  const { off, email, sendsMail } = value
  const change = (next: InboxSettings) =>
    void action.run(async () => {
      await ask('POST', '/api/inbox/settings', nothing, next)
      await settings.refresh()
    })
  return (
    <fieldset className="aw-told-settings" disabled={action.busy}>
      <legend>Tell me when</legend>
      {inboxKinds.map((kind) => (
        <label key={kind}>
          <input
            type="checkbox"
            checked={!off.includes(kind)}
            onChange={() =>
              change({ off: off.includes(kind) ? off.filter((one) => one !== kind) : [...off, kind], email })
            }
          />
          {kindNames[kind]}
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={email && sendsMail}
          disabled={!sendsMail}
          onChange={() => change({ off, email: !email })}
        />
        Also mail me what I have not read after a few minutes
      </label>
      {sendsMail ? null : <span className="ao-quiet">This server sends no mail.</span>}
      <Wrong error={action.error ?? error} />
    </fieldset>
  )
}
