import type { FontBook } from '@agent-whiteboard/engine'
import { LiveBoard, loadBoardFonts } from '@agent-whiteboard/react'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { BoardPage } from './board-page.tsx'
import { Home } from './home.tsx'
import { messageOf, Resource, useResource } from './resource.ts'
import { ask, type Me, me, nothing } from './server.ts'
import { SignIn } from './sign-in.tsx'

type Shown =
  | { readonly at: 'door'; readonly isNew: boolean; readonly invite: string | null }
  | { readonly at: 'home'; readonly person: NonNullable<Me['person']> }
  | { readonly at: 'board'; readonly board: LiveBoard; readonly fonts: FontBook }
  | { readonly at: 'nowhere'; readonly why: string }

let open: LiveBoard | undefined
let fonts: Promise<FontBook> | undefined

/** Works out what to show from who is signed in and the address. */
async function look(): Promise<Shown> {
  open?.close()
  open = undefined
  const { person, isNew } = await ask('GET', '/api/me', me)
  const invite = new URLSearchParams(location.search).get('invite')
  if (person === null) return { at: 'door', isNew, invite }
  if (invite !== null) {
    history.replaceState(null, '', `/${location.hash}`)
    // Somebody who has just signed up with this invitation has used it already.
    const joined = await ask('POST', '/api/invites/accept', z.object({ board: z.string() }), { invite }).catch(
      () => undefined,
    )
    if (joined !== undefined) history.replaceState(null, '', `/#${joined.board}`)
  }
  const id = location.hash.slice(1)
  if (id === '') return { at: 'home', person }
  try {
    fonts ??= loadBoardFonts()
    const [board, ready] = await Promise.all([LiveBoard.open(id), fonts])
    open = board
    return { at: 'board', board, fonts: ready }
  } catch (error) {
    return { at: 'nowhere', why: messageOf(error) }
  }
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
        <h1>Agent Whiteboard</h1>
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
    case 'board':
      return <BoardPage key={value.board.view().id} board={value.board} fonts={value.fonts} />
    case 'nowhere':
      return (
        <main className="ao aw-door">
          <h1>Agent Whiteboard</h1>
          <p role="alert">{value.why}</p>
          <a href="#">All boards</a>
        </main>
      )
  }
}
