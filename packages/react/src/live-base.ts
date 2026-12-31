import {
  type Base,
  type Change,
  cleanName,
  hasStranger,
  isRefusal,
  type KnownPerson,
  type LiveEvent,
  LocalCopy,
  liveEvent,
  type Me,
  type PersonHere,
  type RawEdit,
  type Refusal,
  readChange,
  refuse,
  type Script,
  type ScriptAnswer,
  sizeText,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Effect, Result, type Schema } from 'effect'
import { type AiHome, aiNowOf } from './ai-host.ts'
import {
  aiAnswer,
  cameBack,
  changeHooks,
  keptFile,
  known,
  madeTable,
  madeWebhook,
  nothingMore,
  opened,
  passwords,
  pressed,
  ran,
  recordHistory,
  saved,
  scriptAnswers,
  secrets,
  signedIn,
  syncBases,
  syncStates,
  syncTables,
  trash,
  viewLink,
  viewLinks,
} from './answers.ts'
import {
  type BaseHost,
  type BaseView,
  type ChangeHook,
  type FileHome,
  type MapTiles,
  type NewConnection,
  newId,
  type Run,
  type Secrets,
  type Syncs,
  type TrashItem,
  type ViewLinks,
} from './host.ts'
import { Resource } from './resource.ts'
import { type Came, messageIn, NotDone, posting, readAs, send, tryToSend } from './send.ts'
import { say, sayHeard } from './words/say.ts'

type Answer = { readonly change: Change } | { readonly refused: string }

const readEvent = stored(liveEvent),
  readSaved = stored(saved)
/** The change that the server did, or undefined if the answer cannot be read. */
const changeIn = ({ answer }: Came): Change | undefined =>
  Result.getOrUndefined(Result.try(() => readChange(readSaved(answer).change)))
const pause = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds))
/** Reads from the server, or sends something when there is a body. It rejects with a reason for people. */
const get = <T>(
  address: string,
  shape: Schema.ConstraintDecoder<T>,
  body?: object,
  method = body === undefined ? 'GET' : 'POST',
): Promise<T> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const came = yield* send(address, body === undefined ? { method } : { ...posting(body), method }),
        { ok, status, answer, problem } = came
      if (problem !== undefined) return yield* new NotDone({ status, message: problem })
      if (ok) return yield* readAs(shape, came)
      return yield* new NotDone({ status, message: messageIn(answer) ?? say('The base could not be opened') })
    }),
  )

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
  readonly maps?: MapTiles
  readonly canMail: boolean
  readonly #mostInFile: number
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
  #watching: BaseView['watching']
  readonly #told: () => void
  #line: EventSource | undefined
  #retry: ReturnType<typeof setTimeout> | undefined
  #sending: Promise<void> | undefined
  #steps: Promise<void> = Promise.resolve()
  /** The base has to be at least at this revision before changes are taken again. */
  #anew: number | undefined
  #view: BaseView

  private constructor(
    server: string,
    id: string,
    me: Me,
    { sendTo, canMail, mostInFile, maps }: Omit<typeof signedIn.Type, 'person'>,
    { title, role, limited, revision, base }: Omit<typeof opened.Type, 'base'> & { readonly base: Base },
    told: () => void,
  ) {
    this.#told = told
    this.#server = server
    this.#address = addressOf(server, id)
    this.#id = id
    this.#me = me
    this.sendTo = sendTo
    this.canMail = canMail
    this.#mostInFile = mostInFile
    if (maps !== undefined) this.maps = maps
    this.#title = title
    this.#copy = new LocalCopy(base, revision, me, role, limited)
    this.#view = this.#look()
    this.#listen()
  }
  /**
   * `server` is the address of the server, or empty for the one that served this page. `told` is called when there
   * is something new in the notifications of this person, or when they have read some.
   */
  static async open(id: string, server = '', told: () => void = () => undefined): Promise<LiveBase> {
    const [{ person, ...limits }, base, people] = await Promise.all([
      get(`${server}/api/me`, signedIn),
      get(addressOf(server, id), opened),
      peopleOf(addressOf(server, id)),
    ])
    if (person === null) throw new Error(say('Sign in first'))
    return new LiveBase(server, id, person, limits, { ...base, base: { ...base.base, people } }, told)
  }
  readonly loadPeople = async (): Promise<void> => {
    // Without an answer the names that are known stay.
    const people = await peopleOf(this.#address).catch(() => undefined)
    if (people === undefined || this.#closed !== undefined) return
    this.#copy.know(people)
    this.#tell()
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
      limited: this.#copy.limited,
      me: this.#me,
      people: this.#people,
      waiting,
      connected: this.#connected,
      closed: this.#closed,
      canUndo: this.#done.length + waiting > 0,
      canRedo: this.#undone.length > 0,
      notices: this.#notices,
      watching: this.#watching,
    }
  }
  #tell(): void {
    this.#view = this.#look()
    for (const listener of this.#listeners) listener()
  }
  readonly say = (message: string): void => {
    this.#notices = [...this.#notices.slice(-3), { id: newId(), message: sayHeard(message) }]
    this.#tell()
  }
  readonly forget = (notice: string): void => {
    this.#notices = this.#notices.filter(({ id }) => id !== notice)
    this.#tell()
  }
  get #origin(): string {
    return new URL(this.#server === '' ? '/' : this.#server, location.href).origin
  }
  readonly formAddress = (form: string): string => `${this.#origin}/#form/${this.#id}/${form}`
  readonly appAddress = (): string => `${this.#origin}/app/${this.#id}`
  readonly embedAddress = (form: string): string => `${this.#origin}/form/${this.#id}/${form}`
  readonly formPasswords = async (): Promise<readonly string[]> =>
    (await get(`${this.#address}/form-passwords`, passwords)).forms.map(({ form }) => form)
  readonly setFormPassword = async (form: string, password: string | null): Promise<void> => {
    await get(`${this.#address}/form-passwords`, nothingMore, { form, password })
  }
  readonly recordAddress = (table: string, record: string): string => `${this.#origin}/#${this.#id}/${table}/${record}`
  readonly watch = async (table: string, record: string, on: boolean): Promise<void> => {
    await get(`${this.#address}/watch`, nothingMore, { table, record, on })
  }
  readonly recordHistory = (table: string, record: string, before?: number) =>
    get(
      `${this.#address}/tables/${table}/records/${record}/history${before === undefined ? '' : `?before=${before}`}`,
      recordHistory,
    )
  readonly trash = (after = 0): Promise<{ items: readonly TrashItem[]; count: number; next?: number | undefined }> =>
    get(`${this.#address}/trash?after=${after}`, trash)
  readonly bringBack = async (items: readonly string[]): Promise<readonly string[]> => {
    await this.#sending
    const sent = { changeId: newId(), session: this.#session, items },
      { change, missing } = await get(`${this.#address}/trash`, cameBack, sent),
      made = readChange(change)
    this.#done = [...this.#done, made.id]
    this.#undone = []
    this.#receive(made)
    this.#tell()
    return missing
  }
  readonly runs = async (): Promise<readonly Run[]> => (await get(`${this.#address}/runs`, ran)).runs
  readonly press = async (workflow: string, records: readonly string[]): Promise<void> => {
    const { problem } = await get(`${this.#address}/press`, pressed, {
      workflow,
      records,
    })
    if (problem !== null) throw new Error(problem)
  }
  readonly ai: AiHome = {
    now: new Resource(() => get(`${this.#address}/ai`, aiAnswer).then(aiNowOf)),
    run: async (table, field, records) => {
      await get(`${this.#address}/ai`, nothingMore, { table, field, records })
      await this.ai.now.refresh()
    },
    stop: async (table, field, records) => {
      await get(`${this.#address}/ai/cancel`, nothingMore, { table, field, records })
      await this.ai.now.refresh()
    },
  }
  /** Reads again what waits for AI, if anything has shown it. */
  #lookAtAi(): void {
    if (this.ai.now.read().value !== undefined) void this.ai.now.refresh()
  }
  readonly secrets = (): Promise<Secrets> => get(`${this.#address}/secrets`, secrets)
  readonly makeWebhook = async (workflow: string): Promise<string> =>
    (await get(`${this.#address}/webhooks`, madeWebhook, { workflow })).address
  readonly setSecret = async (host: string, name: string, value: string | null): Promise<void> => {
    await get(`${this.#address}/secrets`, nothingMore, { host, name, value })
  }
  readonly setConnection = async (connection: NewConnection): Promise<void> => {
    await get(`${this.#address}/connections`, nothingMore, connection)
  }
  readonly removeConnection = async (name: string): Promise<void> => {
    await get(`${this.#address}/connections/remove`, nothingMore, { name })
  }
  readonly runScripts = async (scripts: readonly Script[]): Promise<readonly ScriptAnswer[]> =>
    (await get(`${this.#address}/scripts`, scriptAnswers, { scripts })).answers
  readonly changeHooks = async (): Promise<readonly ChangeHook[]> =>
    (await get(`${this.#address}/change-hooks`, changeHooks)).hooks
  readonly removeChangeHook = async (hook: string): Promise<void> => {
    await get(`${this.#address}/change-hooks/remove`, nothingMore, { hook })
  }

  readonly links: ViewLinks = {
    list: async () => (await get(`${this.#address}/links`, viewLinks)).links,
    add: (table, view, settings) => get(`${this.#address}/links`, viewLink, { table, view, ...settings }),
    change: (link, settings) => get(`${this.#address}/links/${link}`, viewLink, settings, 'PATCH'),
    remove: async (link) => {
      await get(`${this.#address}/links/${link}`, nothingMore, undefined, 'DELETE')
    },
  }
  readonly syncs: Syncs = {
    list: async () => (await get(`${this.#address}/syncs`, syncStates)).syncs,
    bases: async () =>
      (await get(`${this.#address}/syncs/from`, syncBases)).bases.map(({ id, title }) => ({ id, name: title })),
    tables: async (base) =>
      (await get(`${this.#address}/syncs/from?base=${encodeURIComponent(base)}`, syncTables)).tables,
    add: async (name, source) => {
      const { table } = await get(`${this.#address}/syncs`, madeTable, { name, ...source })
      return table
    },
    change: async (table, { keeps, minutes }) => {
      const parts = {
        ...(keeps === undefined ? {} : { keeps }),
        ...(minutes === undefined ? {} : { csv: { minutes } }),
      }
      await get(`${this.#address}/syncs/${table}`, nothingMore, parts, 'PATCH')
    },
    update: async (table) => {
      await get(`${this.#address}/syncs/${table}/update`, nothingMore, {})
    },
  }

  readonly files: FileHome = {
    add: async (file) => {
      const name = cleanName(file.name)
      // A browser that sends too much gets cut off, and could not say why.
      if (file.size > this.#mostInFile)
        return refuse('too_large', say('{name} is larger than {size}', { name, size: sizeText(this.#mostInFile) }))
      const came = await Effect.runPromise(
        tryToSend(`${this.#address}/files`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) },
          body: file,
        }),
      )
      if (came?.ok === true) return (await Effect.runPromise(readAs(keptFile, came))).file
      return refuse('invalid', messageIn(came?.answer) ?? say('{name} could not be sent. Try again', { name }))
    },
    address: ({ id, name }, isDownload) =>
      `${this.#address}/files/${id}${isDownload === true ? `?download&name=${encodeURIComponent(name)}` : ''}`,
  }

  readonly edit = (edits: readonly RawEdit[], says: string): Refusal | undefined => {
    if (this.#closed !== undefined) return refuse('not_allowed', say('This base is no longer open here'))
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
        this.say(say('“{change}” was taken back. {problem}', { change: says, problem: answer.refused }))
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
      const response = await Effect.runPromise(tryToSend(`${this.#address}/${what}`, posting(body))),
        change = response?.ok === true ? changeIn(response) : undefined
      if (change !== undefined) return { change }
      if (response?.status === 401) this.#end('signed_out')
      // An answer that broke off says nothing about the change, which the server may have done.
      else if (response?.ok === false && response.status < 500 && response.status !== 429)
        return { refused: messageIn(response.answer) ?? say('The server refused this change') }
      this.#connected = false
      this.#tell()
      await pause(wait)
    }
    return undefined
  }
  #receive(change: Change): void {
    // It came along when the base was loaded again.
    if (change.revision <= this.#copy.revision) {
      this.#copy.drop(change.changeId)
      return
    }
    this.#early.set(change.revision, change)
    this.#takeEarly()
  }
  #takeEarly(): void {
    while (this.#anew === undefined) {
      const next = this.#early.get(this.#copy.revision + 1)
      if (next === undefined) return
      this.#early.delete(next.revision)
      this.#copy.take(next)
      const { base } = this.#copy
      if (
        (next.via === 'web' && next.by !== '' && base.people?.[next.by] === undefined) ||
        hasStranger(base, next.puts)
      )
        void this.loadPeople()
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
      this.#lookAtAi()
      this.#tell()
    }
    line.onmessage = ({ data }) => {
      const event: unknown = JSON.parse(String(data))
      this.#hear(readEvent(event) as LiveEvent)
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
    const response = await Effect.runPromise(tryToSend(this.#address))
    if (this.#closed !== undefined) return
    if (response?.status === 401) this.#end('signed_out')
    else if (response?.status === 404) this.#end('no_access')
    else this.#listen()
  }
  /** Loads the base again, because what this person sees of it is another part now. Edits that wait stay. */
  async #loadAnew(revision: number): Promise<void> {
    const isLoading = this.#anew !== undefined
    this.#anew = Math.max(revision, this.#anew ?? 0)
    if (isLoading) return
    for (let wait = 500; this.#closed === undefined; wait = Math.min(wait * 2, 15_000)) {
      const now = await get(this.#address, opened).catch(() => undefined)
      if (this.#closed !== undefined) return
      if (now === undefined || now.revision < this.#anew) {
        await pause(wait)
        continue
      }
      this.#anew = undefined
      this.#title = now.title
      this.#copy.anew(now.base as Base, now.revision, now.role, now.limited)
      for (const [at, { changeId }] of this.#early)
        if (at <= now.revision) {
          this.#early.delete(at)
          this.#copy.drop(changeId)
        }
      this.#takeEarly()
      this.#tell()
      return
    }
  }
  #hear(event: LiveEvent): void {
    if (event.kind === 'changed') this.#receive(event.change)
    if (event.kind === 'anew') void this.#loadAnew(event.revision)
    if (event.kind === 'people') {
      this.#people = event.people
      if (event.people.some(({ id }) => this.#copy.base.people?.[id] === undefined)) void this.loadPeople()
    }
    if (event.kind === 'base') {
      this.#title = event.title
      const { role, limited, revision } = this.#copy,
        isOther = role !== event.role || limited !== event.limited
      if (isOther && (limited || event.limited)) void this.#loadAnew(revision)
      else this.#copy.may(event.role, event.limited)
    }
    if (event.kind === 'watching') this.#watching = new Set(event.records)
    if (event.kind === 'inbox') this.#told()
    if (event.kind === 'ai') this.#lookAtAi()
    if (event.kind === 'closed') this.#end(event.why)
  }
  #end(why: NonNullable<BaseView['closed']>): void {
    this.#closed = why
    this.#line?.close()
    this.#tell()
  }
}
/** The one place that asks who has a base. */
async function peopleOf(address: string): Promise<Readonly<Record<string, KnownPerson>>> {
  const { people } = await get(`${address}/people`, known)
  return Object.fromEntries(people.map(({ id, name, gone }) => [id, { id, name, ...(gone ? { gone } : {}) }]))
}
const addressOf = (server: string, id: string): string => `${server}/api/bases/${encodeURIComponent(id)}`
