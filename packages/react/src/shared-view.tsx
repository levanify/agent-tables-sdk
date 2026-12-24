import { type Base, base as baseShape, emptyBase, inOrder, type Refusal, refuse } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { z } from 'zod'
import { BaseNow, MayNow } from './cells/base-now.ts'
import { FilesFrom } from './cells/files.tsx'
import { actOn } from './cells/input.tsx'
import { type Opened, RecordPanel } from './editor/record-panel.tsx'
import { TableView } from './editor/views/table-view.tsx'
import { type BaseHost, type BaseView, type FileHome, type MapTiles, useBase } from './host.ts'
import { mapTiles } from './live-base.ts'
import { say, sayHeard } from './words/say.ts'

const answered = z.union([
    z.object({ locked: z.literal(true) }),
    z.object({ csv: z.boolean(), maps: mapTiles.optional(), base: baseShape }),
  ]),
  refused = z.object({ message: z.string() }),
  looksAgain = 20_000
const noOne = () => ({ id: '', name: say('Visitor') }),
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
  #timer: ReturnType<typeof setTimeout> | undefined
  #isClosed = false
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
    await visited.#read()
    if (visited.#problem !== undefined) throw new Error(visited.#problem)
    visited.#wait()
    return visited
  }
  readonly close = (): void => {
    this.#isClosed = true
    clearTimeout(this.#timer)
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
  readonly unlock = async (password: string): Promise<void> => {
    const response = await fetch(`${this.#address}/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    }).catch(() => undefined)
    const answer: unknown = await response?.json().catch(() => undefined)
    if (response?.ok !== true)
      throw new Error(refused.safeParse(answer).data?.message ?? say('There is no connection to the server'))
    this.#pass = z.object({ pass: z.string() }).parse(answer).pass
    await this.#read()
  }
  #wait(): void {
    if (this.#isClosed || this.#problem !== undefined) return
    this.#timer = setTimeout(() => {
      // Nobody sees a page in the background.
      void (document.hidden ? Promise.resolve() : this.#read()).then(() => this.#wait())
    }, looksAgain)
  }
  async #read(): Promise<void> {
    const response = await fetch(this.#address, {
        headers: {
          ...(this.#pass === '' ? {} : { 'X-View-Pass': this.#pass }),
          ...(this.#print === '' ? {} : { 'If-None-Match': this.#print }),
        },
      }).catch(() => undefined),
      answer: unknown = response?.status === 304 ? undefined : await response?.json().catch(() => undefined)
    if (this.#isClosed) return
    const read = response?.ok === true ? answered.safeParse(answer).data : undefined
    this.#connected = response?.status === 304 || read !== undefined
    if (response?.status === 404)
      this.#problem = sayHeard(refused.safeParse(answer).data?.message ?? say('This link does not work'))
    else if (read !== undefined) {
      this.#print = response?.headers.get('ETag') ?? ''
      this.#base = 'base' in read ? (read.base as Base) : undefined
      this.#csv = 'csv' in read && read.csv
      if ('maps' in read && read.maps !== undefined) this.maps = read.maps
      this.#revision++
    } else if (this.#revision === 0) throw new Error(say('There is no connection to the server'))
    this.#tell()
  }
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
    for (const listener of this.#listeners) listener()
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
export function SharedView({ host }: { readonly host: BaseHost }): ReactNode {
  const now = useBase(host),
    [table] = inOrder(now.base.tables),
    [opened, open] = useState<Opened>()
  const act = actOn(host)
  if (table === undefined) return null
  return (
    <BaseNow value={now.base}>
      <MayNow value={now}>
        <FilesFrom value={host.files}>
          <div className="ao at-editor">
            <main className="at-main">
              <TableView
                key={table.id}
                host={host}
                act={act}
                now={now}
                table={table}
                viewId={undefined}
                pickView={() => undefined}
                open={(record, among, of) => open({ table: of, record, ...(among === undefined ? {} : { among }) })}
              />
            </main>
            {opened === undefined ? null : (
              <RecordPanel host={host} act={act} view={now} opened={opened} open={open} close={() => open(undefined)} />
            )}
          </div>
        </FilesFrom>
      </MayNow>
    </BaseNow>
  )
}
