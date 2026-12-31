import { type Base, base as baseShape, emptyBase, inOrder, type Refusal, refuse } from '@agent-tables/engine'
import { loosely } from '@agent-tables/engine/schema'
import { Effect, Result, Schema } from 'effect'
import type { ReactNode } from 'react'
import { mapTiles, onePass } from './answers.ts'
import { actOn } from './cells/input.tsx'
import { doAll, unheard } from './do-all.ts'
import { Around } from './editor/around.tsx'
import { RecordPanel } from './editor/record-panel.tsx'
import { itsOpened, useEditor } from './editor/state.ts'
import { TableView } from './editor/views/table-view.tsx'
import { type BaseHost, type BaseView, type FileHome, type MapTiles, useBase } from './host.ts'
import { messageIn, NotDone, posting, readAs, tryToSend } from './send.ts'
import { say, sayHeard } from './words/say.ts'

const answered = Schema.Union([
    Schema.Struct({ locked: Schema.Literal(true) }),
    Schema.Struct({ csv: Schema.Boolean, maps: Schema.optional(mapTiles), base: baseShape }),
  ]),
  readAnswer = loosely(answered)
const noServer = () => say('There is no connection to the server'),
  noOne = () => ({ id: '', name: say('Visitor') }),
  doNothing = async (): Promise<void> => undefined

/**
 * One view that was shared by a link, for somebody without an account. It only looks, and asks again every now and
 * then whether something changed.
 */
export class VisitedView implements BaseHost {
  readonly #address: string
  readonly #listeners = new Set<() => void>()
  #pass = ''
  #print = ''
  readonly #closed = new AbortController()
  #problem: string | undefined
  #base: Base | undefined
  #revision = 0
  #connected = true
  #csv = false
  maps?: MapTiles
  #view: BaseView
  private constructor(token: string, server: string) {
    this.#address = `${server}/api/views/${encodeURIComponent(token)}`
    this.#view = this.#look()
  }
  /** Throws with the reason if the link does not work. */
  static async open(token: string, server = ''): Promise<VisitedView> {
    const visited = new VisitedView(token, server)
    await Effect.runPromise(visited.#read)
    if (visited.#problem !== undefined) return Promise.reject(new NotDone({ status: 404, message: visited.#problem }))
    Effect.runFork(visited.#lookAgain, { signal: visited.#closed.signal })
    return visited
  }
  readonly close = (): void => {
    this.#closed.abort()
  }
  /** Whether it needs its password first. */
  get isLocked(): boolean {
    return this.#base === undefined
  }
  /** Why it cannot be seen any more. */
  get problem(): string | undefined {
    return this.#problem
  }
  /** Throws with the reason if the password is not taken. */
  readonly unlock = (password: string): Promise<void> =>
    Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const came = yield* tryToSend(`${this.#address}/open`, posting({ password }))
        if (came?.ok !== true)
          return yield* new NotDone({ status: came?.status ?? 0, message: messageIn(came?.answer) ?? noServer() })
        this.#pass = (yield* readAs(onePass, came)).pass
        return yield* this.#read
      }),
    )
  readonly #read: Effect.Effect<void, NotDone> = Effect.gen({ self: this }, function* () {
    const headers = {
        ...(this.#pass === '' ? {} : { 'X-View-Pass': this.#pass }),
        ...(this.#print === '' ? {} : { 'If-None-Match': this.#print }),
      },
      came = yield* tryToSend(this.#address, { headers }),
      answer = came?.answer
    if (this.#closed.signal.aborted) return undefined
    const read = came?.ok === true ? Result.getOrUndefined(readAnswer(answer)) : undefined
    this.#connected = came?.status === 304 || read !== undefined
    if (came?.status === 404) this.#problem = sayHeard(messageIn(answer) ?? say('This link does not work'))
    else if (read !== undefined) {
      this.#print = came?.headers.get('ETag') ?? ''
      this.#base = 'base' in read ? read.base : undefined
      this.#csv = 'csv' in read && read.csv
      if ('maps' in read && read.maps !== undefined) this.maps = read.maps
      this.#revision++
    } else if (this.#revision === 0) return yield* new NotDone({ status: 0, message: noServer() })
    this.#tell()
    return undefined
  })
  /** Asks again and again, but not for a page in the background, which nobody sees. */
  readonly #lookAgain = Effect.suspend(() => (document.hidden ? Effect.void : this.#read)).pipe(
    Effect.catchDefect((error) => Effect.sync(() => unheard(error))),
    Effect.delay('20 seconds'),
    Effect.repeat({ while: () => this.#problem === undefined }),
  )
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  readonly view = (): BaseView => this.#view
  #look(): BaseView {
    const base = this.#base ?? emptyBase
    return {
      id: 'a_visited',
      title: inOrder(base.tables)[0]?.name ?? '',
      base,
      revision: this.#revision,
      role: 'viewer',
      limited: false,
      me: noOne(),
      people: [],
      waiting: 0,
      connected: this.#connected,
      closed: undefined,
      canUndo: false,
      canRedo: false,
      notices: [],
    }
  }
  #tell(): void {
    this.#view = this.#look()
    doAll(this.#listeners)
  }
  /** Addresses cannot say more than the link itself, so the pass goes with them. */
  #with(path: string, more: readonly string[] = []): string {
    const asks = [...(this.#pass === '' ? [] : [`pass=${encodeURIComponent(this.#pass)}`]), ...more].join('&')
    return `${this.#address}/${path}${asks === '' ? '' : `?${asks}`}`
  }
  get visits(): NonNullable<BaseHost['visits']> {
    return { csv: this.#csv ? this.#with('csv') : undefined }
  }
  readonly files: FileHome = {
    add: async () => refuse('not_allowed', say('This can only be looked at')),
    address: ({ id }, isDownload) => this.#with(`files/${id}`, isDownload === true ? ['download'] : []),
  }
  readonly edit = (): Refusal => refuse('not_allowed', say('This can only be looked at'))
  readonly loadPeople = doNothing
  readonly undo = doNothing
  readonly redo = doNothing
  readonly say = (): void => undefined
  readonly forget = (): void => undefined
}

/** One table view alone, with the panel of a record beside it. For a host that `visits`. */
export const SharedView = ({ host }: { readonly host: BaseHost }): ReactNode => (
  <Around host={host}>
    <OneView host={host} />
  </Around>
)
function OneView({ host }: { readonly host: BaseHost }): ReactNode {
  const now = useBase(host),
    [table] = inOrder(now.base.tables),
    opened = useEditor(itsOpened),
    act = actOn(host)
  if (table === undefined) return null
  return (
    <div className="ao at-editor">
      <main className="at-main">
        <TableView key={table.id} host={host} act={act} now={now} table={table} />
      </main>
      {opened === undefined ? null : <RecordPanel host={host} act={act} view={now} opened={opened} />}
    </div>
  )
}
