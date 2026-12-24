import { type Inbox, type InboxItem, type InboxKind, type InboxSettings, inbox, inboxKinds } from '@agent-tables/engine'
import { IconPress, PopupPress, Press, say, sayCount, sayList } from '@agent-tables/react'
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
        says={say('Notifications')}
        label={unread === 0 ? say('Notifications') : say('Notifications, {count} unread', { count: unread })}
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
        <h2>{say('Notifications')}</h2>
        <span className="ao-spread" />
        <Press
          says={say('Mark all as read')}
          off={(value?.unread ?? 0) === 0 || action.busy}
          onPress={() => void read()}
        />
        <IconPress
          icon="settings"
          says={say('Settings of notifications')}
          on={isSetting}
          onPress={() => setSetting(!isSetting)}
        />
      </header>
      <Wrong error={action.error ?? error} />
      {isSetting ? <Settings /> : null}
      {value !== undefined && all.length === 0 ? (
        <p className="ao-empty">
          {say('Mentions, answers, records you are put in and changes of records you watch appear here.')}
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
          says={say('Show older')}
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
    address = `#${base}/${table}/${record}`,
    place = { table: tableName, base: title, when: when(at) }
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
        <b>{inWords(item)}</b>
        {text === '' ? null : <span>{text}</span>}
        <span>
          {read ? say('{table} in {base} · {when}', place) : say('Unread · {table} in {base} · {when}', place)}
        </span>
      </a>
    </li>
  )
}

const mostNamed = 3
/** Who did what to which record. The mails say it in English, with `inboxText` of the engine. */
function inWords({ kind, who, fields, recordName: record, more }: InboxItem): string {
  const some = (names: readonly string[], rest: (count: number) => string) =>
    sayList(names.length <= mostNamed ? names : [...names.slice(0, mostNamed - 1), rest(names.length - mostNamed + 1)])
  const people = some(who, (count) => say('{count} others', { count })),
    named = some(fields, (count) => say('{count} more fields', { count }))
  switch (kind) {
    case 'mention':
      return say('{people} mentioned you on {record}', { people, record })
    case 'reply':
      return say('{people} answered in a thread on {record}', { people, record })
    case 'comment':
      return say('{people} commented on {record}', { people, record })
    case 'assigned':
      return more === 0
        ? say('{people} put you in {fields} of {record}', { people, fields: named, record })
        : sayCount(
            more,
            '{people} put you in {fields} of {record} and {count} more record',
            '{people} put you in {fields} of {record} and {count} more records',
            { people, fields: named, record },
          )
    case 'change':
      return more === 0
        ? say('{people} changed {fields} of {record}', { people, fields: named, record })
        : sayCount(
            more,
            '{people} changed {fields} of {record} and {count} more record',
            '{people} changed {fields} of {record} and {count} more records',
            { people, fields: named, record },
          )
  }
}
const kindNames = (): Readonly<Record<InboxKind, string>> => ({
  mention: say('Somebody mentions me'),
  reply: say('Somebody answers in a thread I am in'),
  comment: say('Somebody comments on a record I watch or made'),
  assigned: say('Somebody puts me in a record'),
  change: say('Somebody changes a record I watch'),
})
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
      <legend>{say('Tell me when')}</legend>
      {inboxKinds.map((kind) => (
        <label key={kind}>
          <input
            type="checkbox"
            checked={!off.includes(kind)}
            onChange={() =>
              change({ off: off.includes(kind) ? off.filter((one) => one !== kind) : [...off, kind], email })
            }
          />
          {kindNames()[kind]}
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={email && sendsMail}
          disabled={!sendsMail}
          onChange={() => change({ off, email: !email })}
        />
        {say('Also mail me what I have not read after a few minutes')}
      </label>
      {sendsMail ? null : <span className="ao-quiet">{say('This server sends no mail.')}</span>}
      <Wrong error={action.error ?? error} />
    </fieldset>
  )
}
