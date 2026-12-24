import { opensAsApp } from '@agent-tables/engine'
import { LiveBase, type Opened, say, VisitedView } from '@agent-tables/react'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { AppPage } from './app-page.tsx'
import { BasePage } from './base-page.tsx'
import { FormPlace, formAt, lookAt, type OpenAt } from './form-place.tsx'
import { Home } from './home.tsx'
import { hearInbox } from './inbox.tsx'
import { messageOf, Resource, useResource } from './resource.ts'
import { ask, type Me, me, nothing } from './server.ts'
import { SignIn } from './sign-in.tsx'
import { ViewPage } from './view-page.tsx'

type Shown =
  | { readonly at: 'door'; readonly isNew: boolean; readonly invite: string | null }
  | { readonly at: 'home'; readonly person: NonNullable<Me['person']> }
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
/** Other sites can show the page at /embed/. So nothing is there that needs an account. */
const isEmbedded = /^\/embed(\/|$)/.test(location.pathname)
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
  const { person, isNew } = await ask('GET', '/api/me', me)
  const invite = new URLSearchParams(location.search).get('invite')
  if (person === null) return { at: 'door', isNew, invite }
  if (invite !== null) {
    history.replaceState(null, '', `/${location.hash}`)
    // Somebody who has just signed up with this invitation has used it already.
    const joined = await ask('POST', '/api/invites/accept', z.object({ base: z.string() }), { invite }).catch(
      () => undefined,
    )
    if (joined !== undefined) history.replaceState(null, '', `/#${joined.base}`)
  }
  if (id === '') return { at: 'home', person }
  try {
    const base = await LiveBase.open(id, '', hearInbox)
    open = base
    return inside(base)
  } catch (error) {
    return { at: 'nowhere', why: messageOf(error) }
  }
}
function leave(): void {
  open?.close()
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
addEventListener('hashchange', () => void shown.refresh())
addEventListener('beforeunload', (event) => {
  if (open !== undefined && open.view().waiting > 0) event.preventDefault()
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
      return <SignIn isNew={value.isNew} invite={value.invite} done={again} />
    case 'home':
      return (
        <Home me={value.person} signOut={() => void ask('POST', '/api/sign-out', nothing, {}).then(again, again)} />
      )
    case 'base':
      return <BasePage key={value.turn} base={value.base} start={value.start} />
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
