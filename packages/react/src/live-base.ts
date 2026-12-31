import {
  type Change,
  cleanName,
  hasStranger,
  isRefusal,
  type KnownPerson,
  LocalCopy,
  liveEvent,
  type Me,
  type RawEdit,
  type Refusal,
  readChange,
  refuse,
  type Script,
  type ScriptAnswer,
  sizeText,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Effect, Result, Schedule, type Schema } from 'effect'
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
import { doAll, unheard } from './do-all.ts'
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
import {
  type Command,
  type CopyCommand,
  isForCopy,
  isOver,
  type Loaded,
  type Message,
  type Model,
  modelOf,
  update,
} from './live-state.ts'
import { Resource } from './resource.ts'
import { type Came, messageIn, NotDone, posting, readAs, send, tryToSend } from './send.ts'
import { say } from './words/say.ts'

const readEvent = stored(liveEvent),
  readSaved = stored(saved)
type Answer = { readonly change: Change } | { readonly refused: string }
const again = 'again'
/** Undefined if the change has to be sent again, because it is not known whether the server did it. */
function answerIn(came: Came | undefined): Answer | undefined {
  if (came === undefined || came.status === 401 || came.status === 429 || came.status >= 500) return undefined
  if (!came.ok) return { refused: messageIn(came.answer) ?? say('The server refused this change') }
  // An answer that broke off says nothing about the change.
  return Result.getOrUndefined(Result.try(() => ({ change: readChange(readSaved(came.answer).change) })))
}
/** Half a second at first, then longer and longer, up to 15 seconds. */
const calmly = Schedule.min([Schedule.exponential(500), Schedule.spaced(15_000)])
/** Reads from the server, or sends something when there is a body. What goes wrong has a reason for people. */
const ask = Effect.fnUntraced(function* <T>(
  address: string,
  shape: Schema.ConstraintDecoder<T>,
  body?: object,
  method = body === undefined ? 'GET' : 'POST',
) {
  const came = yield* send(address, body === undefined ? { method } : { ...posting(body), method }),
    { ok, status, answer, problem } = came
  if (problem !== undefined) return yield* new NotDone({ status, message: problem })
  if (ok) return yield* readAs(shape, came)
  return yield* new NotDone({ status, message: messageIn(answer) ?? say('The base could not be opened') })
})
/** The same as a promise, which rejects with that reason, or with the error of `fetch` if nothing came back. */
const get = <T>(address: string, shape: Schema.ConstraintDecoder<T>, body?: object, method?: string): Promise<T> =>
  Effect.runPromise(
    Effect.catchTag(ask(address, shape, body, method), 'NoConnection', ({ cause }) => Effect.die(cause)),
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
  readonly #copy: LocalCopy
  #model: Model
  readonly #told: () => void
  #line: EventSource | undefined
  /** Ends what is of no use once the base is closed. What was typed is not among it. */
  readonly #end = new AbortController()
  #view: BaseView

  private constructor(
    server: string,
    id: string,
    me: Me,
    { sendTo, canMail, mostInFile, maps }: Omit<typeof signedIn.Type, 'person'>,
    start: Loaded,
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
    this.#model = modelOf(start)
    this.#copy = new LocalCopy(start.base, start.revision, me, start.role, start.limited)
    this.#view = this.#look()
    this.#listen(start.revision)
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
    if (person === null) return Promise.reject(new NotDone({ status: 401, message: say('Sign in first') }))
    return new LiveBase(server, id, person, limits, { ...base, base: { ...base.base, people } }, told)
  }
  readonly loadPeople = async (): Promise<void> => {
    // Without an answer the names that are known stay.
    const people = await peopleOf(this.#address).catch(() => undefined)
    if (people !== undefined) this.#happened({ is: 'people known', people })
  }
  /** Ends what is shown. Edits that wait are still sent, for as long as the page is open. */
  readonly close = (): void => this.#happened({ is: 'left' })

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  readonly view = (): BaseView => this.#view
  #look(): BaseView {
    const { title, revision, role, limited, people, connected, closed, notices, watching } = this.#model,
      { done, undone, waiting } = this.#model
    return {
      ...{ id: this.#id, title, base: this.#copy.base, revision, role, limited, me: this.#me, people },
      ...{ waiting: waiting.length, connected, closed, notices, watching },
      canUndo: done.length + waiting.length > 0,
      canRedo: undone.length > 0,
    }
  }
  /**
   * The one way in which something changes here: `update` says what, and the rest is done from here. A listener that
   * throws stops none of it, because the page counts on what it asked for.
   */
  #happened(message: Message): void {
    const [model, commands] = update(this.#model, message)
    this.#model = model
    // The copy goes first, so that everything about one message shows at once.
    for (const command of commands) if (isForCopy(command)) this.#copyDoes(command)
    this.#view = this.#look()
    doAll([
      () => doAll(this.#listeners),
      ...commands.flatMap((command) => (isForCopy(command) ? [] : [() => this.#carryOut(command)])),
    ])
  }
  /** The same for what a request says. The request goes on, whatever a listener throws. */
  #heard(message: Message): void {
    try {
      this.#happened(message)
    } catch (error) {
      unheard(error)
    }
  }
  #copyDoes(command: CopyCommand): void {
    switch (command.do) {
      case 'take': {
        const { change } = command
        this.#copy.take(change)
        const { base } = this.#copy
        if (
          (change.via === 'web' && change.by !== '' && base.people?.[change.by] === undefined) ||
          hasStranger(base, change.puts)
        )
          void this.loadPeople()
        return
      }
      case 'drop':
        this.#copy.drop(command.changeId)
        return
      case 'anew': {
        const { base, revision, role, limited } = command.now
        this.#copy.anew(base, revision, role, limited)
        return
      }
      case 'may':
        this.#copy.may(command.role, command.limited)
        return
      case 'know':
        this.#copy.know(command.people)
        return
    }
  }
  #carryOut(command: Exclude<Command, CopyCommand>): void {
    switch (command.do) {
      case 'send': {
        const { changeId, baseRevision, says, edits } = command.edit
        void Effect.runPromise(
          this.#ask('changes', { changeId, baseRevision, says, edits, session: this.#session }, (answer) => {
            if (answer === undefined) return { is: 'given up', what: 'send' }
            return 'refused' in answer
              ? { is: 'refused', changeId, why: answer.refused, notice: newId() }
              : { is: 'saved', changeId, change: answer.change }
          }),
        )
        return
      }
      case 'step':
        void Effect.runPromise(
          this.#ask(
            'undo',
            { changeId: command.changeId, session: this.#session, undoes: command.undoes },
            (answer) => {
              if (answer === undefined) return { is: 'given up', what: 'step' }
              return 'refused' in answer
                ? { is: 'step refused', why: answer.refused, notice: newId() }
                : { is: 'stepped', change: answer.change }
            },
          ),
        )
        return
      case 'listen':
        this.#listen(command.after)
        return
      case 'look later':
        void Effect.runFork(this.#lookLater, { signal: this.#end.signal })
        return
      case 'hang up':
        this.#line?.close()
        this.#end.abort()
        return
      case 'load':
        void Effect.runFork(this.#load, { signal: this.#end.signal })
        return
      case 'meet':
        if (command.people.some((id) => this.#copy.base.people?.[id] === undefined)) void this.loadPeople()
        return
      case 'tell':
        this.#told()
        return
      case 'look at ai':
        // Only if anything has shown what waits for AI.
        if (this.ai.now.read().value !== undefined) void this.ai.now.refresh()
        return
    }
  }
  /** Is there when `isSo` is true for what the page knows. */
  #until(isSo: (model: Model) => boolean): Promise<void> {
    return Effect.runPromise(
      Effect.callback<void>((resume) => {
        const look = () => isSo(this.#model) && resume(Effect.void),
          stop = this.subscribe(look)
        look()
        return Effect.sync(stop)
      }),
    )
  }
  readonly say = (message: string): void => this.#happened({ is: 'said', notice: newId(), message })
  readonly forget = (notice: string): void => this.#happened({ is: 'forget', notice })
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
    await this.#until(({ sending }) => sending === undefined)
    const sent = { changeId: newId(), session: this.#session, items },
      { change, missing } = await get(`${this.#address}/trash`, cameBack, sent)
    this.#happened({ is: 'brought back', change: readChange(change) })
    return missing
  }
  readonly runs = async (): Promise<readonly Run[]> => (await get(`${this.#address}/runs`, ran)).runs
  readonly press = async (workflow: string, records: readonly string[]): Promise<void> => {
    const { problem } = await get(`${this.#address}/press`, pressed, {
      workflow,
      records,
    })
    if (problem !== null) await Promise.reject(new NotDone({ status: 0, message: problem }))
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
    if (isOver(this.#model)) return refuse('not_allowed', say('This base is no longer open here'))
    const edit = this.#copy.edit(newId(), says, edits)
    if (isRefusal(edit)) return edit
    this.#happened({ is: 'edited', edit })
    return undefined
  }
  readonly undo = (): Promise<void> => this.#step('undo')
  readonly redo = (): Promise<void> => this.#step('redo')
  #step(way: 'undo' | 'redo'): Promise<void> {
    const changeId = newId()
    this.#happened({ is: 'step', way, changeId })
    return this.#until(({ steps }) => !steps.some((step) => step.changeId === changeId))
  }
  /**
   * Asks until there is an answer, or until this person may not any more. The server does a change once, however often it is
   * sent. A request that has begun is never cut off, because what somebody typed is in it.
   */
  readonly #ask = (what: 'changes' | 'undo', body: unknown, told: (answer: Answer | undefined) => Message) =>
    Effect.suspend(() =>
      this.#model.closed !== undefined
        ? Effect.succeed(undefined)
        : tryToSend(`${this.#address}/${what}`, posting(body)),
    ).pipe(
      Effect.flatMap((came) => {
        if (this.#model.closed !== undefined && came === undefined) return Effect.succeed(undefined)
        const answer = answerIn(came)
        if (answer !== undefined) return Effect.succeed(answer)
        if (came?.status === 401) this.#heard({ is: 'signed out' })
        this.#heard({ is: 'not reached' })
        return Effect.fail(again)
      }),
      Effect.retry(calmly),
      Effect.catch(() => Effect.succeed(undefined)),
      Effect.map((answer) => this.#heard(told(answer))),
    )

  #listen(after: number): void {
    const line = new EventSource(`${this.#address}/live?after=${after}`)
    this.#line = line
    line.onopen = () => this.#happened({ is: 'line opened' })
    line.onmessage = ({ data }) => {
      const event: unknown = JSON.parse(String(data))
      this.#happened({ is: 'heard', event: readEvent(event) })
    }
    line.onerror = () => this.#happened({ is: 'line lost', isOver: line.readyState === EventSource.CLOSED })
  }
  readonly #lookLater = Effect.sleep(5_000).pipe(
    Effect.andThen(Effect.suspend(() => tryToSend(this.#address))),
    Effect.map((came) => this.#heard({ is: 'looked', status: came?.status })),
  )
  readonly #load = Effect.suspend(() => ask(this.#address, opened)).pipe(
    // What comes may be from before the change that made the page load it.
    Effect.filterOrFail(
      ({ revision }) => revision >= (this.#model.anew ?? 0),
      () => again,
    ),
    Effect.retry(calmly),
    Effect.map((now) => this.#heard({ is: 'loaded', now })),
  )
}
/** The one place that asks who has a base. */
async function peopleOf(address: string): Promise<Readonly<Record<string, KnownPerson>>> {
  const { people } = await get(`${address}/people`, known)
  return Object.fromEntries(people.map(({ id, name, gone }) => [id, { id, name, ...(gone ? { gone } : {}) }]))
}
const addressOf = (server: string, id: string): string => `${server}/api/bases/${encodeURIComponent(id)}`
