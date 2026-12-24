import {
  type Base,
  base as baseShape,
  type Change,
  isRefusal,
  type LiveEvent,
  LocalCopy,
  liveEvent,
  type Me,
  type PersonHere,
  type RawEdit,
  type Refusal,
  type Role,
  readChange,
  refuse,
  roles,
} from '@agent-tables/engine'
import { z } from 'zod'
import { type BaseHost, type BaseView, newId, type Run } from './host.ts'

const opened = z.object({ title: z.string(), role: z.enum(roles), revision: z.number(), base: baseShape })
const signedIn = z.object({
  person: z.object({ id: z.string(), name: z.string() }).nullable(),
  sendTo: z.array(z.string()).default([]),
})
const saved = z.object({ change: z.unknown() })
const refused = z.object({ message: z.string() })
const ran = z.object({
  runs: z.array(
    z.object({ at: z.string(), workflow: z.string(), records: z.number(), problem: z.string().nullable() }),
  ),
})
type Answer = { readonly change: Change } | { readonly refused: string }

const pause = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds))
async function get<T extends z.ZodType>(address: string, shape: T): Promise<z.output<T>> {
  const response = await fetch(address)
  const body: unknown = await response.json()
  if (!response.ok) throw new Error(refused.safeParse(body).data?.message ?? 'The base could not be opened')
  return shape.parse(body)
}

/**
 * A base that lives on a server. Edits show at once and are sent one after another in the background.
 * Changes of others arrive over one open line.
 */
export class LiveBase implements BaseHost {
  readonly #server: string
  readonly #address: string
  readonly #id: string
  readonly #me: Me
  readonly sendTo: readonly string[]
  readonly #session = newId()
  readonly #listeners = new Set<() => void>()
  readonly #early = new Map<number, Change>()
  #copy: LocalCopy
  #done: readonly string[] = []
  #undone: readonly string[] = []
  #title: string
  #people: readonly PersonHere[] = []
  #notices: BaseView['notices'] = []
  #connected = true
  #closed: BaseView['closed']
  #line: EventSource | undefined
  #retry: ReturnType<typeof setTimeout> | undefined
  #sending: Promise<void> | undefined
  #steps: Promise<void> = Promise.resolve()
  #view: BaseView

  private constructor(
    server: string,
    id: string,
    me: Me,
    sendTo: readonly string[],
    { title, role, revision, base }: { title: string; role: Role; revision: number; base: Base },
  ) {
    this.#server = server
    this.#address = addressOf(server, id)
    this.#id = id
    this.#me = me
    this.sendTo = sendTo
    this.#title = title
    this.#copy = new LocalCopy(base, revision, me, role)
    this.#view = this.#look()
    this.#listen()
  }
  /** `server` is the address of the server, or empty for the one that served this page. */
  static async open(id: string, server = ''): Promise<LiveBase> {
    const [{ person, sendTo }, base] = await Promise.all([
      get(`${server}/api/me`, signedIn),
      get(addressOf(server, id), opened),
    ])
    if (person === null) throw new Error('Sign in first')
    return new LiveBase(server, id, person, sendTo, base)
  }
  readonly close = (): void => {
    this.#closed ??= 'signed_out'
    clearTimeout(this.#retry)
    this.#line?.close()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  readonly view = (): BaseView => this.#view
  #look(): BaseView {
    const waiting = this.#copy.waiting.length
    return {
      id: this.#id,
      title: this.#title,
      base: this.#copy.base,
      revision: this.#copy.revision,
      role: this.#copy.role,
      me: this.#me,
      people: this.#people,
      waiting,
      connected: this.#connected,
      closed: this.#closed,
      canUndo: this.#done.length + waiting > 0,
      canRedo: this.#undone.length > 0,
      notices: this.#notices,
    }
  }
  #tell(): void {
    this.#view = this.#look()
    for (const listener of this.#listeners) listener()
  }
  readonly say = (message: string): void => {
    this.#notices = [...this.#notices.slice(-3), { id: newId(), message }]
    this.#tell()
  }
  readonly forget = (notice: string): void => {
    this.#notices = this.#notices.filter(({ id }) => id !== notice)
    this.#tell()
  }
  readonly formAddress = (form: string): string =>
    `${new URL(this.#server === '' ? '/' : this.#server, location.href).origin}/#form/${this.#id}/${form}`
  readonly runs = async (): Promise<readonly Run[]> => (await get(`${this.#address}/runs`, ran)).runs

  readonly edit = (edits: readonly RawEdit[], says: string): Refusal | undefined => {
    if (this.#closed !== undefined) return refuse('not_allowed', 'This base is no longer open here')
    const done = this.#copy.edit(newId(), says, edits)
    if (isRefusal(done)) return done
    this.#undone = []
    this.#tell()
    this.#send()
    return undefined
  }
  #send(): void {
    this.#sending ??= this.#sendAll().finally(() => {
      this.#sending = undefined
    })
  }
  async #sendAll(): Promise<void> {
    for (let next = this.#copy.waiting[0]; next !== undefined; next = this.#copy.waiting[0]) {
      const { changeId, baseRevision, says, edits } = next
      const answer = await this.#ask('changes', { changeId, baseRevision, says, edits, session: this.#session })
      if (answer === undefined) return
      if ('refused' in answer) {
        this.#copy.drop(changeId)
        this.say(`“${says}” was taken back. ${answer.refused}`)
      } else {
        this.#done = [...this.#done, answer.change.id]
        this.#receive(answer.change)
        // Others may have changed the base first, and those changes are still on their way.
        while (this.#copy.waiting.some((one) => one.changeId === changeId)) {
          if (this.#closed !== undefined) return
          await pause(30)
        }
      }
      this.#tell()
    }
  }
  /** Asks until there is an answer. The server does a change once, however often it is sent. */
  async #ask(what: 'changes' | 'undo', body: unknown): Promise<Answer | undefined> {
    for (let wait = 500; this.#closed === undefined; wait = Math.min(wait * 2, 15_000)) {
      const response = await fetch(`${this.#address}/${what}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(() => undefined)
      const answer: unknown = await response?.json().catch(() => undefined)
      if (response?.ok === true && answer !== undefined) return { change: readChange(saved.parse(answer).change) }
      if (response?.status === 401) this.#end('signed_out')
      else if (response !== undefined && response.status < 500 && response.status !== 429)
        return { refused: refused.safeParse(answer).data?.message ?? 'The server refused this change' }
      this.#connected = false
      this.#tell()
      await pause(wait)
    }
    return undefined
  }
  #receive(change: Change): void {
    if (change.revision <= this.#copy.revision) return
    this.#early.set(change.revision, change)
    for (;;) {
      const next = this.#early.get(this.#copy.revision + 1)
      if (next === undefined) return
      this.#early.delete(next.revision)
      this.#copy.take(next)
    }
  }

  readonly undo = (): Promise<void> => this.#step('undo')
  readonly redo = (): Promise<void> => this.#step('redo')
  /** Redo undoes the undo, so both are changes like any other and everybody sees them. */
  #step(way: 'undo' | 'redo'): Promise<void> {
    this.#steps = this.#steps.then(async () => {
      await this.#sending
      const from = way === 'undo' ? this.#done : this.#undone,
        undoes = from.at(-1)
      if (undoes === undefined) return
      const answer = await this.#ask('undo', { changeId: newId(), session: this.#session, undoes })
      if (answer === undefined) return
      const rest = from.filter((id) => id !== undoes)
      if (way === 'undo') this.#done = rest
      else this.#undone = rest
      if ('refused' in answer) this.say(answer.refused)
      else {
        if (way === 'undo') this.#undone = [...this.#undone, answer.change.id]
        else this.#done = [...this.#done, answer.change.id]
        this.#receive(answer.change)
      }
      this.#tell()
    })
    return this.#steps
  }

  #listen(): void {
    const line = new EventSource(`${this.#address}/live?after=${this.#copy.revision}`)
    this.#line = line
    line.onopen = () => {
      this.#connected = true
      this.#tell()
    }
    line.onmessage = ({ data }) => {
      const event: unknown = JSON.parse(String(data))
      this.#hear(liveEvent.parse(event) as LiveEvent)
      this.#tell()
    }
    line.onerror = () => {
      this.#connected = false
      this.#tell()
      // The browser tries again by itself, but not after an answer such as 401 or 502.
      if (line.readyState !== EventSource.CLOSED || this.#closed !== undefined) return
      this.#retry = setTimeout(() => void this.#listenAgain(), 5_000)
    }
  }
  async #listenAgain(): Promise<void> {
    const response = await fetch(this.#address).catch(() => undefined)
    if (this.#closed !== undefined) return
    if (response?.status === 401) this.#end('signed_out')
    else if (response?.status === 404) this.#end('no_access')
    else this.#listen()
  }
  #hear(event: LiveEvent): void {
    if (event.kind === 'changed') this.#receive(event.change)
    if (event.kind === 'people') this.#people = event.people
    if (event.kind === 'base') {
      this.#title = event.title
      this.#copy.role = event.role
    }
    if (event.kind === 'closed') this.#end(event.why)
  }
  #end(why: NonNullable<BaseView['closed']>): void {
    this.#closed = why
    this.#line?.close()
    this.#tell()
  }
}
const addressOf = (server: string, id: string): string => `${server}/api/bases/${encodeURIComponent(id)}`
