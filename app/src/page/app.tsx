import { LiveBase, say, VisitedView } from '@agent-tables/react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { AppPage } from './app-page.tsx'
import { BasePage } from './base-page.tsx'
import { Door } from './door.tsx'
import { FormPlace, lookAt } from './form-place.tsx'
import { Home } from './home.tsx'
import { hearInbox } from './inbox.tsx'
import { askedAt, Places } from './places.ts'
import { Resource, useResource } from './resource.ts'
import { ask, me } from './server.ts'
import { ViewPage } from './view-page.tsx'

const places = new Places({
  me: () => ask('GET', '/api/me', me),
  form: lookAt,
  view: (token) => VisitedView.open(token),
  base: (id) => LiveBase.open(id, '', hearInbox),
})
const shown = new Resource(() => places.go(askedAt(location)))
/** Goes where the address says. Going back leaves no box, so what is typed in one is saved first, as leaving it does. */
function follow(): void {
  const box = document.activeElement
  if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) flushSync(() => box.blur())
  // Going on now would lose the text while the page asks whose stays. Cancel goes on writing it here.
  const question = document.querySelector<HTMLDialogElement>('dialog[open]:has(.at-both)')
  if (question === null) return void shown.refresh()
  question.addEventListener('close', () => question.returnValue !== '' && void shown.refresh(), { once: true })
}
addEventListener('hashchange', follow)
addEventListener('beforeunload', (event) => {
  if (places.isSending) event.preventDefault()
})

export function App(): ReactNode {
  const { value, error } = useResource(shown)
  if (error !== undefined) return <Failed why={error} />
  if (value === undefined) return null
  switch (value.at) {
    case 'door':
      return <Door />
    case 'home':
      return <Home me={value.person} organizations={value.organizations} />
    case 'base':
      return <BasePage key={value.turn} base={value.base} start={value.start} canShare={value.canShare} />
    case 'app':
      return (
        <AppPage
          key={`${value.base.view().id} ${value.turn}`}
          base={value.base}
          page={value.page}
          start={value.start}
        />
      )
    case 'form':
      return <FormPlace key={`${value.form.address}?${value.form.given}`} {...value.form} />
    case 'view':
      return <ViewPage visited={value.visited} />
    case 'nowhere':
      return (
        <main className="ao aw-door">
          <h1>Agent Tables</h1>
          <p role="alert">{value.why}</p>
          {value.isAlone ? null : <a href="#">{say('All bases')}</a>}
        </main>
      )
    case 'failed':
      return <Failed why={value.why} />
  }
}
const Failed = ({ why }: { readonly why: string }): ReactNode => (
  <main className="ao aw-door">
    <h1>Agent Tables</h1>
    <p role="alert">{why}</p>
    <button type="button" className="ao-press" data-look="main" onClick={() => void shown.refresh()}>
      {say('Try again')}
    </button>
  </main>
)
