import { groupedPages, pagesFor } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { BaseNow, MayNow, useMayBuild, useMayWrite } from '../cells/base-now.ts'
import { FilesFrom } from '../cells/files.tsx'
import { keepPage } from '../cells/files-input.tsx'
import { actOn } from '../cells/input.tsx'
import { Icon } from '../controls/icon.tsx'
import { type Extension, ExtensionsHere, PickedRecords } from '../extensions/extension.tsx'
import { type BaseHost, useBase } from '../host.ts'
import { say } from '../words/say.ts'
import { undoKeys } from './fields.ts'
import { type Opened, RecordPanel } from './record-panel.tsx'
import { DashboardScreen } from './screens/dashboard.tsx'

interface App {
  readonly host: BaseHost
  /** The page to show. The first one without it, or if this person has no such page. */
  readonly page?: string | undefined
  readonly goTo: (page: string) => void
  /** A record to open at once. */
  readonly start?: Opened | undefined
  /** Those that a page shows, and what they have to say about a record. */
  readonly extensions?: readonly Extension[]
  /** Stands below the pages, such as the way back to the base. */
  readonly foot?: ReactNode
}
/** The pages of a base as an app of their own, without tables, views and building tools. */
export const BaseApp = (props: App): ReactNode => {
  const now = useBase(props.host)
  return (
    <BaseNow value={now.base}>
      <MayNow value={now}>
        <FilesFrom value={props.host.files}>
          <Pages {...props} />
        </FilesFrom>
      </MayNow>
    </BaseNow>
  )
}
function Pages({ host, page: wanted, goTo, start, extensions = [], foot }: App): ReactNode {
  const now = useBase(host),
    act = actOn(host),
    [opened, open] = useState(start),
    [picked] = useState(() => new PickedRecords()),
    mayWrite = useMayWrite(),
    mayBuild = useMayBuild()
  const { base, role, title } = now,
    pages = groupedPages(pagesFor(base, role)),
    all = pages.flatMap((group) => group.pages),
    page = all.find(({ id }) => id === wanted) ?? all[0],
    name = base.app?.name ?? title
  const here = {
    list: extensions,
    common: {
      base,
      role,
      mayWrite,
      mayBuild,
      me: now.me,
      edit: act,
      say: host.say,
      open: (table: string, record: string) => open({ table, record }),
    },
    screen: { table: undefined, view: undefined },
    picked,
    opened,
  }
  const app = (
    <div className="ao at-editor at-app" onDragOver={keepPage} onKeyDown={undoKeys(host)}>
      <nav className="at-app-nav" data-color={base.app?.color ?? 'gray'} aria-label={say('Pages of {name}', { name })}>
        <h1 className="at-cut">{name}</h1>
        {pages.map((group) => (
          <section key={group.name ?? ''} aria-label={group.name}>
            {group.name === undefined ? null : <h2 className="at-app-group">{group.name}</h2>}
            {group.pages.map((one) => (
              <button
                key={one.id}
                type="button"
                className="ao-press at-menu-item at-app-page"
                aria-current={one === page ? 'page' : undefined}
                onClick={() => {
                  open(undefined)
                  goTo(one.id)
                }}
              >
                <Icon name={one.icon ?? 'chart'} />
                <span className="at-cut">{one.name}</span>
              </button>
            ))}
          </section>
        ))}
        {foot === undefined ? null : <footer>{foot}</footer>}
      </nav>
      <main className="at-main" aria-label={page?.name}>
        {page === undefined ? (
          <div className="at-welcome">
            <h2>{say('There are no pages here yet')}</h2>
            <p>{say('Pages made in the base appear here.')}</p>
          </div>
        ) : (
          <DashboardScreen
            key={page.id}
            isApp
            host={host}
            act={act}
            now={now}
            dashboard={page}
            open={(table, record) => open({ table, record })}
            goTo={goTo}
          />
        )}
      </main>
      {opened === undefined ? null : (
        <RecordPanel host={host} act={act} view={now} opened={opened} open={open} close={() => open(undefined)} />
      )}
    </div>
  )
  return <ExtensionsHere value={extensions.length === 0 ? undefined : here}>{app}</ExtensionsHere>
}
