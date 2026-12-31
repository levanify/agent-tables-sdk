import { opensAsApp } from '@agent-tables/engine'
import { LiveBase, type Opened, say, VisitedView } from '@agent-tables/react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { AppPage } from './app-page.tsx'
import { BasePage } from './base-page.tsx'
import { Door } from './door.tsx'
import { FormPlace, formAt, lookAt, type OpenAt } from './form-place.tsx'
import { Home } from './home.tsx'
import { hearInbox } from './inbox.tsx'
import { messageOf, Resource, useResource } from './resource.ts'
import { ask, type Me, me } from './server.ts'
import { ViewPage } from './view-page.tsx'

type Shown =
  | { readonly at: 'door' }
  | { readonly at: 'home'; readonly person: NonNullable<Me['person']>; readonly organizations: Me['organizations'] }
  | { readonly at: 'base'; readonly base: LiveBase; readonly start: Opened | undefined; readonly turn: number }
  | {
      readonly at: 'app'
      readonly base: LiveBase
      readonly page: string | undefined
      readonly start: Opened | undefined
      readonly turn: number
    }
  | { readonly at: 'form'; readonly form: OpenAt }
  | { readonly at: 'view'; readonly visited: VisitedView }
  | { readonly at: 'nowhere'; readonly why: string; readonly isAlone?: boolean }

let open: LiveBase | undefined, visited: VisitedView | undefined
/** Bases that this page left. Some of what was written there may still be on its way. */
const left = new Set<LiveBase>()
/** Other sites can show the page at /embed/. So nothing is there that needs an account. */
const isEmbedded = /^\/embed(\/|$)/.test(location.pathname)
/** Whether there are others to share with. */
let hasOthers = false
/** Counts up each time a base or a record is asked for, so that the same record opens again after it was closed. */
let turn = 0

/** Works out what to show from who is signed in and the address. */
async function look(): Promise<Shown> {
  const form = formAt(location)
  if (form !== undefined) {
    leave()
    try {
      return { at: 'form', form: await lookAt(form) }
    } catch (error) {
      return { at: 'nowhere', why: messageOf(error), isAlone: location.pathname !== '/' }
    }
  }
  // #app/<base>/<page> shows only the pages of a base.
  const isApp = location.hash.startsWith('#app/'),
    [id = '', table, record] = location.hash.slice(isApp ? 5 : 1).split('/')
  const inside = (base: LiveBase): Shown => {
    const start = isApp ? undefined : startIn(base, table, record)
    if (!isApp && !opensAsApp(base.view().base, base.view().role)) return { at: 'base', base, start, turn: ++turn }
    // Going to another page leaves the app as it is, so the focus stays in its list of pages.
    return { at: 'app', base, page: isApp ? table : undefined, start, turn: start === undefined ? turn : ++turn }
  }
  // A link to another record of the base that is open leaves it open.
  if (open !== undefined && open.view().closed === undefined && open.view().id === id) return inside(open)
  leave()
  const token = /^#view\/([\w-]+)$/.exec(location.hash)?.[1]
  if (token !== undefined)
    try {
      visited = await VisitedView.open(token)
      return { at: 'view', visited }
    } catch (error) {
      return { at: 'nowhere', why: messageOf(error), isAlone: isEmbedded }
    }
  if (isEmbedded) return { at: 'nowhere', why: say('There is nothing to show at this address'), isAlone: true }
  const { person, organizations, isAlone } = await ask('GET', '/api/me', me)
  if (person === null) return { at: 'door' }
  hasOthers = !isAlone
  if (id === '') return { at: 'home', person, organizations }
  try {
    const base = await LiveBase.open(id, '', hearInbox)
    open = base
    return inside(base)
  } catch (error) {
    return { at: 'nowhere', why: messageOf(error) }
  }
}
function leave(): void {
  for (const base of left) if (base.view().waiting === 0) left.delete(base)
  if (open !== undefined) {
    open.close()
    left.add(open)
  }
  open = undefined
  visited?.close()
  visited = undefined
}
/** The record that the address asks for. */
function startIn(base: LiveBase, table = '', record = ''): Opened | undefined {
  if (record === '') return undefined
  if (base.view().base.tables[table]?.records[record] !== undefined) return { table, record }
  base.say(say('The record in this link is not in the base. It may have been deleted'))
  return undefined
}
const shown = new Resource<Shown>(look)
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
  const isWaiting = (base: LiveBase) => base.view().closed === undefined && base.view().waiting > 0
  if ((open !== undefined && open.view().waiting > 0) || [...left].some(isWaiting)) event.preventDefault()
})

export function App(): ReactNode {
  const { value, error } = useResource(shown)
  const again = () => void shown.refresh()
  if (error !== undefined)
    return (
      <main className="ao aw-door">
        <h1>Agent Tables</h1>
        <p role="alert">{error}</p>
        <button type="button" className="ao-press" data-look="main" onClick={again}>
          {say('Try again')}
        </button>
      </main>
    )
  if (value === undefined) return null
  switch (value.at) {
    case 'door':
      return <Door />
    case 'home':
      return <Home me={value.person} organizations={value.organizations} />
    case 'base':
      return <BasePage key={value.turn} base={value.base} start={value.start} canShare={hasOthers} />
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
          {value.isAlone === true ? null : <a href="#">{say('All bases')}</a>}
        </main>
      )
  }
}
