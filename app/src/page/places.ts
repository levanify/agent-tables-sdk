import { opensAsApp } from '@agent-tables/engine'
import { type LiveBase, type Opened, say } from '@agent-tables/react'
import { tried } from '@agent-tables/react/beside'
import { Effect } from 'effect'
import { type FormAt, formAt, type OpenAt } from './form-place.tsx'
import type { Me } from './server.ts'

/** What an address asks for. */
export type Asked =
  | { readonly at: 'form'; readonly form: FormAt; readonly isAlone: boolean }
  | { readonly at: 'view'; readonly token: string; readonly isAlone: boolean }
  | { readonly at: 'home' }
  | {
      readonly at: 'base'
      readonly id: string
      /** The table of a record, or the page of the app. */
      readonly part: string | undefined
      readonly record: string | undefined
      /** Shows only the pages of the base. */
      readonly isApp: boolean
    }
  /** Other sites can show the page at /embed/. So nothing is there that needs an account. */
  | { readonly at: 'nothing' }
export function askedAt(address: Pick<Location, 'pathname' | 'search' | 'hash'>): Asked {
  const { pathname, hash } = address,
    form = formAt(address),
    isEmbedded = /^\/embed(\/|$)/.test(pathname),
    token = /^#view\/([\w-]+)$/.exec(hash)?.[1]
  if (form !== undefined) return { at: 'form', form, isAlone: pathname !== '/' }
  if (token !== undefined) return { at: 'view', token, isAlone: isEmbedded }
  if (isEmbedded) return { at: 'nothing' }
  // #app/<base>/<page> shows only the pages of a base.
  const isApp = hash.startsWith('#app/'),
    [id = '', part, record] = hash.slice(isApp ? 5 : 1).split('/')
  return id === '' ? { at: 'home' } : { at: 'base', id, part, record, isApp }
}

type OpenBase = Pick<LiveBase, 'view' | 'say' | 'close'>
interface OpenView {
  readonly close: () => void
}
export type Shown<Base, View> =
  | { readonly at: 'door' }
  | { readonly at: 'home'; readonly person: NonNullable<Me['person']>; readonly organizations: Me['organizations'] }
  | {
      readonly at: 'base'
      readonly base: Base
      readonly start: Opened | undefined
      readonly turn: number
      /** Whether there are others to share with. */
      readonly canShare: boolean
    }
  | {
      readonly at: 'app'
      readonly base: Base
      readonly page: string | undefined
      readonly start: Opened | undefined
      readonly turn: number
    }
  | { readonly at: 'form'; readonly form: OpenAt }
  | { readonly at: 'view'; readonly visited: View }
  | { readonly at: 'nowhere'; readonly why: string; readonly isAlone: boolean }
  /** The server did not even say who is signed in, which may work in a moment. */
  | { readonly at: 'failed'; readonly why: string }

/** How each kind of place opens. They reject with a reason for people. */
interface Opens<Base, View> {
  readonly me: () => Promise<Me>
  readonly form: (at: FormAt) => Promise<OpenAt>
  readonly view: (token: string) => Promise<View>
  readonly base: (id: string) => Promise<Base>
}
/** The place that is open: at most one base or view at a time. */
export class Places<Base extends OpenBase, View extends OpenView> {
  readonly #opens: Opens<Base, View>
  #base: Base | undefined
  #visited: View | undefined
  /** Bases that this page left. Some of what was written there may still be on its way. */
  readonly #left = new Set<Base>()
  #hasOthers = false
  /** Counts up each time a base or a record is asked for, so that the same record opens again after it was closed. */
  #turn = 0
  /** Counts the places that were asked for, because an earlier one may answer after a later one. */
  #count = 0
  constructor(opens: Opens<Base, View>) {
    this.#opens = opens
  }
  /** Whether something that was written still has to reach the server. */
  get isSending(): boolean {
    const isWaiting = (base: Base) => base.view().closed === undefined && base.view().waiting > 0
    return (this.#base?.view().waiting ?? 0) > 0 || [...this.#left].some(isWaiting)
  }
  /** Opens what the address asks for, and leaves what was open. */
  readonly go = (asked: Asked): Promise<Shown<Base, View>> => {
    const count = ++this.#count
    // A link to another record of the base that is open leaves it open.
    if (asked.at === 'base' && this.#base !== undefined) {
      const { closed, id } = this.#base.view()
      if (closed === undefined && id === asked.id) return Promise.resolve(this.#inside(this.#base, asked))
    }
    this.#leave()
    return Effect.runPromise(
      this.#open(asked, () => count === this.#count).pipe(
        Effect.catch((why) =>
          Effect.succeed({ at: 'nowhere' as const, why, isAlone: 'isAlone' in asked && asked.isAlone }),
        ),
      ),
    )
  }
  #open(asked: Asked, isWanted: () => boolean): Effect.Effect<Shown<Base, View>, string> {
    const { me, form, view, base } = this.#opens
    switch (asked.at) {
      case 'form':
        return Effect.map(
          tried(() => form(asked.form)),
          (form) => ({ at: 'form', form }),
        )
      case 'view':
        return Effect.map(
          tried(() => view(asked.token)),
          (visited) => {
            if (isWanted()) this.#visited = visited
            else visited.close()
            return { at: 'view', visited }
          },
        )
      case 'nothing':
        return Effect.succeed({ at: 'nowhere', why: say('There is nothing to show at this address'), isAlone: true })
      case 'home':
      case 'base':
        return tried(me).pipe(
          Effect.matchEffect({
            onFailure: (why) => Effect.succeed({ at: 'failed' as const, why }),
            onSuccess: ({ person, organizations, isAlone }): Effect.Effect<Shown<Base, View>, string> => {
              if (person === null) return Effect.succeed({ at: 'door' })
              this.#hasOthers = !isAlone
              if (asked.at === 'home') return Effect.succeed({ at: 'home', person, organizations })
              return Effect.map(
                tried(() => base(asked.id)),
                (opened) => {
                  // Somebody went on meanwhile, so nobody would ever close it.
                  if (isWanted()) this.#base = opened
                  else opened.close()
                  return this.#inside(opened, asked)
                },
              )
            },
          }),
        )
    }
  }
  #inside(base: Base, { part, record = '', isApp }: Extract<Asked, { readonly at: 'base' }>): Shown<Base, View> {
    const start = isApp ? undefined : startIn(base, part, record),
      { base: inside, role } = base.view()
    if (!isApp && !opensAsApp(inside, role))
      return { at: 'base', base, start, turn: ++this.#turn, canShare: this.#hasOthers }
    // Going to another page leaves the app as it is, so the focus stays in its list of pages.
    const turn = start === undefined ? this.#turn : ++this.#turn
    return { at: 'app', base, page: isApp ? part : undefined, start, turn }
  }
  #leave(): void {
    for (const base of this.#left) if (base.view().waiting === 0) this.#left.delete(base)
    if (this.#base !== undefined) {
      this.#base.close()
      this.#left.add(this.#base)
    }
    this.#base = undefined
    this.#visited?.close()
    this.#visited = undefined
  }
}
/** The record that the address asks for. */
function startIn(base: OpenBase, table = '', record = ''): Opened | undefined {
  if (record === '') return undefined
  if (base.view().base.tables[table]?.records[record] !== undefined) return { table, record }
  base.say(say('The record in this link is not in the base. It may have been deleted'))
  return undefined
}
