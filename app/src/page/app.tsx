import type { OpenForm } from '@agent-tables/engine'
import { FormPage, LiveBase, type Opened, VisitedView } from '@agent-tables/react'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { BasePage } from './base-page.tsx'
import { Home } from './home.tsx'
import { messageOf, Resource, useResource } from './resource.ts'
import { ask, type Me, me, nothing, openForm } from './server.ts'
import { SignIn } from './sign-in.tsx'
import { ViewPage } from './view-page.tsx'

type Shown =
  | { readonly at: 'door'; readonly isNew: boolean; readonly invite: string | null }
  | { readonly at: 'home'; readonly person: NonNullable<Me['person']> }
  | { readonly at: 'base'; readonly base: LiveBase; readonly start: Opened | undefined }
  | { readonly at: 'form'; readonly address: string; readonly given: string; readonly form: OpenForm }
  | { readonly at: 'view'; readonly visited: VisitedView }
  | { readonly at: 'nowhere'; readonly why: string }

let open: LiveBase | undefined, visited: VisitedView | undefined
/** Other sites can show the pages under /embed. So nothing is there that needs an account. */
const isEmbedded = /^\/embed(\/|$)/.test(location.pathname)

/** Works out what to show from who is signed in and the address. */
async function look(): Promise<Shown> {
  const [id = '', table, record] = location.hash.slice(1).split('/')
  // A link to another record of the base that is open leaves it open.
  if (open !== undefined && open.view().closed === undefined && open.view().id === id)
    return { at: 'base', base: open, start: startIn(open, table, record) }
  open?.close()
  open = undefined
  visited?.close()
  visited = undefined
  // Answers to start with can stand at the end of the address, or where other sites put them.
  const form = /^#form\/([^/]+)\/([^/?]+)(?:\?(.*))?$/.exec(location.hash)
  if (form !== null) {
    const address = `/api/forms/${form[1]}/${form[2]}`,
      given = `${location.search.slice(1)}&${form[3] ?? ''}`
    try {
      return { at: 'form', address, given, form: (await ask('GET', address, openForm)) as OpenForm }
    } catch (error) {
      return { at: 'nowhere', why: messageOf(error) }
    }
  }
  const token = /^#view\/([\w-]+)$/.exec(location.hash)?.[1]
  if (token !== undefined)
    try {
      visited = await VisitedView.open(token)
      return { at: 'view', visited }
    } catch (error) {
      return { at: 'nowhere', why: messageOf(error) }
    }
  if (isEmbedded) return { at: 'nowhere', why: 'There is nothing to show at this address' }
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
    const base = await LiveBase.open(id)
    open = base
    return { at: 'base', base, start: startIn(base, table, record) }
  } catch (error) {
    return { at: 'nowhere', why: messageOf(error) }
  }
}
/** The record that the address asks for. */
function startIn(base: LiveBase, table = '', record = ''): Opened | undefined {
  if (record === '') return undefined
  if (base.view().base.tables[table]?.records[record] !== undefined) return { table, record }
  base.say('The record in this link is not in the base. It may have been deleted')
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
          Try again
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
      return <BasePage key={`${value.base.view().id} ${value.start?.record}`} base={value.base} start={value.start} />
    case 'form':
      return (
        <main>
          <FormPage
            key={`${value.address}?${value.given}`}
            open={value.form}
            address={value.given}
            go={(next) => location.assign(next)}
            send={(answers) => ask('POST', value.address, nothing, { answers }).then(() => undefined, messageOf)}
          />
        </main>
      )
    case 'view':
      return <ViewPage visited={value.visited} />
    case 'nowhere':
      return (
        <main className="ao aw-door">
          <h1>Agent Tables</h1>
          <p role="alert">{value.why}</p>
          {isEmbedded ? null : <a href="#">All bases</a>}
        </main>
      )
  }
}
