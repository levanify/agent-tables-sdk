import type { ReactNode } from 'react'
import { useState } from 'react'
import { Icon } from '../controls/icon.tsx'
import { IconPress } from '../controls/press.tsx'
import { say } from '../words/say.ts'
import { type Extension, Guard, useExtensionProps } from './extension.tsx'

/** The panel beside the page that lists the extensions, and shows the one that is picked. */
export function ExtensionList({
  list,
  close,
}: {
  /** The ones that have a panel. */
  readonly list: readonly Extension[]
  readonly close: () => void
}): ReactNode {
  const [id, pick] = useState<string | undefined>(list.length === 1 ? list[0]?.id : undefined),
    props = useExtensionProps()
  const extension = list.find((one) => one.id === id),
    Show = extension?.panel
  return (
    <aside
      className="ao-panel at-record"
      aria-label={extension?.name ?? say('Extensions')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close()
      }}
    >
      <div className="ao-panel-head">
        {extension === undefined || list.length === 1 ? null : (
          <IconPress icon="left" says={say('All extensions')} onPress={() => pick(undefined)} />
        )}
        <span className="at-cut">{extension?.name ?? say('Extensions')}</span>
        <span className="ao-spread" />
        <IconPress icon="close" says={say('Close')} onPress={close} />
      </div>
      <div className="ao-panel-part">
        {extension === undefined || Show === undefined || props === undefined ? (
          list.map(({ id, name, icon, about }) => (
            <button key={id} type="button" className="ao-press at-extension" onClick={() => pick(id)}>
              <Icon name={icon ?? 'extension'} />
              <span>
                <b>{name}</b>
                {about === undefined ? null : <span className="ao-quiet">{about}</span>}
              </span>
            </button>
          ))
        ) : (
          <Guard key={extension.id} name={extension.name}>
            {/* Another table starts the panel anew, so that nothing of the old one is left in it. */}
            <Show key={props.table?.id} {...props} />
          </Guard>
        )}
      </div>
    </aside>
  )
}
