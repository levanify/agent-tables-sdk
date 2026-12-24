import { type Base, type Dashboard, inOrder, pageIcons, type Role, roles } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { Icon } from '../../controls/icon.tsx'
import { say } from '../../words/say.ts'
import { Choose } from '../screens/chart-fields.tsx'
import { Colors } from '../screens/widget-parts.tsx'

const forWhom = (): Readonly<Record<Role, string>> => ({
  viewer: say('Everyone who has the base'),
  commenter: say('People who may comment, and above'),
  editor: say('People who may edit, and above'),
  owner: say('Owners'),
})
/** How a page is listed: its name, icon, group and place, and who it is for. */
export function PageDialog({
  act,
  base,
  page,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly page: Dashboard
  readonly close: () => void
}): ReactNode {
  const pages = inOrder(base.dashboards),
    others = pages.filter(({ id }) => id !== page.id),
    // The page that it stands before now. An empty text is the end of the list.
    follower = pages[pages.indexOf(page) + 1]?.id ?? ''
  const [draft, setDraft] = useState({
    name: page.name,
    icon: page.icon,
    group: page.group ?? '',
    role: page.role ?? 'viewer',
    before: follower,
  })
  const groups = [...new Set(pages.flatMap(({ group }) => group ?? []))]
  const save = () => {
    const { name, icon, group, role, before } = draft
    const edit = {
      edit: 'changeDashboard',
      dashboard: page.id,
      name: name.trim() || page.name,
      icon: icon ?? null,
      group: group.trim() || null,
      role: role === 'viewer' ? null : role,
      ...(before === follower ? {} : { before: before || null }),
    }
    if (act([edit], 'Set up a page')) close()
  }
  return (
    <Dialog title={say('Settings of {name}', { name: page.name })} close={close} done={save}>
      <label className="ao-field">
        {say('Name')}
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
        />
      </label>
      <div className="ao-field" role="group" aria-label={say('Icon')}>
        {say('Icon')}
        <span className="at-page-icons">
          {pageIcons.map((icon) => (
            <button
              key={icon}
              type="button"
              className="ao-press"
              title={icon}
              aria-label={icon}
              aria-pressed={draft.icon === icon}
              onClick={() => setDraft({ ...draft, icon: draft.icon === icon ? undefined : icon })}
            >
              <Icon name={icon} />
            </button>
          ))}
        </span>
      </div>
      <label className="ao-field">
        {say('Group')}
        <input
          className="ao-input"
          list="page-groups"
          maxLength={60}
          placeholder={say('No group')}
          value={draft.group}
          onChange={(event) => setDraft({ ...draft, group: event.currentTarget.value })}
        />
        <datalist id="page-groups">
          {groups.map((group) => (
            <option key={group} value={group} />
          ))}
        </datalist>
      </label>
      {others.length === 0 ? null : (
        <Choose
          says={say('Stands before')}
          value={draft.before || undefined}
          none={say('Nothing, it is the last one')}
          options={others.map(({ id, name }) => [id, name])}
          change={(before) => setDraft({ ...draft, before: before ?? '' })}
        />
      )}
      <Choose
        says={say('Who it is for')}
        value={draft.role}
        options={roles.map((role) => [role, forWhom()[role]])}
        change={(role) => setDraft({ ...draft, role: (role ?? 'viewer') as Role })}
      />
      <p className="ao-quiet">
        {say(
          'Others do not see the page in their list. This keeps lists short, and does not keep anything secret: everyone who has the base can read what is in it.',
        )}
      </p>
    </Dialog>
  )
}
/** How the pages look as an app of their own. */
export function AppDialog({
  act,
  base,
  title,
  address,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly title: string
  /** Where people open it. */
  readonly address: string | undefined
  readonly close: () => void
}): ReactNode {
  const [draft, setDraft] = useState({
    name: base.app?.name ?? '',
    color: base.app?.color,
    opens: base.app?.opens === true,
  })
  return (
    <Dialog
      title={say('The app of this base')}
      close={close}
      done={() => {
        const { name, color, opens } = draft
        if (act([{ edit: 'setApp', name: name.trim() || null, color: color ?? null, opens }], 'Set up the app')) close()
      }}
    >
      <p className="ao-quiet">
        {say('The pages of this base on their own, without its tables, views and building tools.')}
      </p>
      {address === undefined ? null : (
        <label className="ao-field">
          {say('Address, for people who have the base')}
          <input className="ao-input" readOnly value={address} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
      <label className="ao-field">
        {say('Name')}
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          placeholder={title}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
        />
      </label>
      <Colors says={say('Color')} value={draft.color} change={(color) => setDraft({ ...draft, color })} />
      <label className="at-tick">
        <input
          type="checkbox"
          checked={draft.opens}
          onChange={(event) => setDraft({ ...draft, opens: event.currentTarget.checked })}
        />
        {say('People who may not edit see the app when they open the base')}
      </label>
    </Dialog>
  )
}
