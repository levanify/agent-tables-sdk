import {
  appNames,
  type Base,
  base as baseShape,
  type Change,
  cleanName,
  hasStranger,
  heldFile,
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
  roles,
  type Script,
  type ScriptAnswer,
  sizeText,
} from '@agent-tables/engine'
import { z } from 'zod'
import { type AiHome, aiNow } from './ai-host.ts'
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
import { say, sayHeard } from './words/say.ts'

const opened = z.object({
  title: z.string(),
  role: z.enum(roles),
  limited: z.boolean().default(false),
  revision: z.number(),
  base: baseShape,
})
export const mapTiles = z.object({ tiles: z.string(), credit: z.string().optional() })
const signedIn = z.object({
  person: z.object({ id: z.string(), name: z.string() }).nullable(),
  sendTo: z.array(z.string()).default([]),
  canMail: z.boolean().default(false),
  mostInFile: z.number().default(Number.POSITIVE_INFINITY),
  maps: mapTiles.optional(),
})
const keptFile = z.object({ file: heldFile })
const known = z.object({
  people: z.array(z.object({ id: z.string(), name: z.string(), gone: z.literal(true).optional() })),
})
const saved = z.object({ change: z.unknown() })
const refused = z.object({ message: z.string() })
const ran = z.object({
  runs: z.array(
    z.object({
      at: z.string(),
      workflow: z.string(),
      records: z.number(),
      problem: z.string().nullable(),
      took: z.number().nullable().default(null),
      waiting: z.number().default(0),
      steps: z
        .array(
          z.object({
            says: z.string(),
            waiting: z.number().optional(),
            problem: z.string().optional(),
            again: z.string().optional(),
          }),
        )
        .default([]),
    }),
  ),
})
const secrets = z.object({
  webhooks: z.array(z.object({ workflow: z.string(), created: z.string() })),
  headers: z.array(z.object({ host: z.string(), name: z.string() })),
  connections: z.array(z.object({ name: z.string(), app: z.enum(appNames), host: z.string() })).default([]),
})
const scriptAnswers = z.object({
  answers: z.array(z.union([z.object({ output: z.json() }), z.object({ problem: z.string() })])),
})
const changeHooks = z.object({
  hooks: z.array(
    z.object({
      hook: z.string(),
      host: z.string(),
      table: z.string().optional(),
      addedBy: z.string(),
      waiting: z.number(),
      problem: z.string().optional(),
      stopped: z.string().optional(),
    }),
  ),
})
const passwords = z.object({ forms: z.array(z.object({ form: z.string() })) })
const recordHistory = z.object({
  changes: z.array(
    z.object({
      id: z.string(),
      revision: z.number(),
      at: z.string(),
      by: z.string(),
      byName: z.string(),
      via: z.enum(['web', 'agent', 'form', 'workflow', 'ai', 'sync']),
      says: z.string(),
      what: z.enum(['added', 'changed', 'deleted']),
      fields: z.array(z.object({ field: z.string(), before: z.string(), after: z.string() })),
    }),
  ),
  next: z.number().optional(),
})
const trashItem = z.object({
  item: z.string(),
  kind: z.enum(['table', 'record', 'field', 'view']),
  name: z.string(),
  table: z.string().default(''),
  byName: z.string(),
  at: z.string(),
})
const trash = z.object({ items: z.array(trashItem), count: z.number(), next: z.number().optional() })
const cameBack = z.object({ change: z.unknown(), missing: z.array(z.string()) })
const viewLink = z.object({
  id: z.string(),
  table: z.string(),
  view: z.string(),
  name: z.string(),
  address: z.string().optional(),
  embed: z.string().optional(),
  hasPassword: z.boolean(),
  ends: z.string().optional(),
  csv: z.boolean(),
  madeBy: z.string(),
  problem: z.string().optional(),
})
const syncState = z.object({
  table: z.string(),
  kind: z.enum(['view', 'csv']),
  keeps: z.boolean(),
  updated: z.string().nullable(),
  problem: z.string().nullable(),
  setUpBy: z.string().optional(),
  minutes: z.number().optional(),
})
const named = z.object({ id: z.string(), name: z.string() })
type Answer = { readonly change: Change } | { readonly refused: string }

const posting = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
const pause = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds))
/** Reads from the server, or sends something when there is a body. */
async function get<T extends z.ZodType>(
  address: string,
  shape: T,
  body?: object,
  method = body === undefined ? 'GET' : 'POST',
): Promise<z.output<T>> {
  const response = await fetch(address, body === undefined ? { method } : { ...posting(body), method })
  const answer: unknown = await response.json()
  if (!response.ok) throw new Error(refused.safeParse(answer).data?.message ?? say('The base could not be opened'))
  return shape.parse(answer)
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
    { sendTo, canMail, mostInFile, maps }: Omit<z.output<typeof signedIn>, 'person'>,
    { title, role, limited, revision, base }: Omit<z.output<typeof opened>, 'base'> & { readonly base: Base },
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
    await get(`${this.#address}/form-passwords`, z.object({}), { form, password })
  }
  readonly recordAddress = (table: string, record: string): string => `${this.#origin}/#${this.#id}/${table}/${record}`
  readonly watch = async (table: string, record: string, on: boolean): Promise<void> => {
    await get(`${this.#address}/watch`, z.object({}), { table, record, on })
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
    const { problem } = await get(`${this.#address}/press`, z.object({ problem: z.string().nullable() }), {
      workflow,
      records,
    })
    if (problem !== null) throw new Error(problem)
  }
  readonly ai: AiHome = {
    now: new Resource(() => get(`${this.#address}/ai`, aiNow)),
    run: async (table, field, records) => {
      await get(`${this.#address}/ai`, z.object({}), { table, field, records })
      await this.ai.now.refresh()
    },
    stop: async (table, field, records) => {
      await get(`${this.#address}/ai/cancel`, z.object({}), { table, field, records })
      await this.ai.now.refresh()
    },
  }
  /** Reads again what waits for AI, if anything has shown it. */
  #lookAtAi(): void {
    if (this.ai.now.read().value !== undefined) void this.ai.now.refresh()
  }
  readonly secrets = (): Promise<Secrets> => get(`${this.#address}/secrets`, secrets)
  readonly makeWebhook = async (workflow: string): Promise<string> =>
    (await get(`${this.#address}/webhooks`, z.object({ address: z.string() }), { workflow })).address
  readonly setSecret = async (host: string, name: string, value: string | null): Promise<void> => {
    await get(`${this.#address}/secrets`, z.object({}), { host, name, value })
  }
  readonly setConnection = async (connection: NewConnection): Promise<void> => {
    await get(`${this.#address}/connections`, z.object({}), connection)
  }
  readonly removeConnection = async (name: string): Promise<void> => {
    await get(`${this.#address}/connections/remove`, z.object({}), { name })
  }
  readonly runScripts = async (scripts: readonly Script[]): Promise<readonly ScriptAnswer[]> =>
    (await get(`${this.#address}/scripts`, scriptAnswers, { scripts })).answers
  readonly changeHooks = async (): Promise<readonly ChangeHook[]> =>
    (await get(`${this.#address}/change-hooks`, changeHooks)).hooks
  readonly removeChangeHook = async (hook: string): Promise<void> => {
    await get(`${this.#address}/change-hooks/remove`, z.object({}), { hook })
  }

  readonly links: ViewLinks = {
    list: async () => (await get(`${this.#address}/links`, z.object({ links: z.array(viewLink) }))).links,
    add: (table, view, settings) => get(`${this.#address}/links`, viewLink, { table, view, ...settings }),
    change: (link, settings) => get(`${this.#address}/links/${link}`, viewLink, settings, 'PATCH'),
    remove: async (link) => {
      await get(`${this.#address}/links/${link}`, z.object({}), undefined, 'DELETE')
    },
  }
  readonly syncs: Syncs = {
    list: async () => (await get(`${this.#address}/syncs`, z.object({ syncs: z.array(syncState) }))).syncs,
    bases: async () =>
      (
        await get(
          `${this.#address}/syncs/from`,
          z.object({ bases: z.array(z.object({ id: z.string(), title: z.string() })) }),
        )
      ).bases.map(({ id, title }) => ({ id, name: title })),
    tables: async (base) =>
      (
        await get(
          `${this.#address}/syncs/from?base=${encodeURIComponent(base)}`,
          z.object({ tables: z.array(named.extend({ views: z.array(named) })) }),
        )
      ).tables,
    add: async (name, source) => {
      const { table } = await get(`${this.#address}/syncs`, z.object({ table: z.string() }), { name, ...source })
      return table
    },
    change: async (table, { keeps, minutes }) => {
      const parts = {
        ...(keeps === undefined ? {} : { keeps }),
        ...(minutes === undefined ? {} : { csv: { minutes } }),
      }
      await get(`${this.#address}/syncs/${table}`, z.object({}), parts, 'PATCH')
    },
    update: async (table) => {
      await get(`${this.#address}/syncs/${table}/update`, z.object({}), {})
    },
  }

  readonly files: FileHome = {
    add: async (file) => {
      const name = cleanName(file.name)
      // A browser that sends too much gets cut off, and could not say why.
      if (file.size > this.#mostInFile)
        return refuse('too_large', say('{name} is larger than {size}', { name, size: sizeText(this.#mostInFile) }))
      const response = await fetch(`${this.#address}/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) },
        body: file,
      }).catch(() => undefined)
      const answer: unknown = await response?.json().catch(() => undefined)
      if (response?.ok === true) return keptFile.parse(answer).file
      return refuse(
        'invalid',
        refused.safeParse(answer).data?.message ?? say('{name} could not be sent. Try again', { name }),
      )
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
      const response = await fetch(`${this.#address}/${what}`, posting(body)).catch(() => undefined)
      const answer: unknown = await response?.json().catch(() => undefined)
      if (response?.ok === true && answer !== undefined) return { change: readChange(saved.parse(answer).change) }
      if (response?.status === 401) this.#end('signed_out')
      else if (response !== undefined && response.status < 500 && response.status !== 429)
        return { refused: refused.safeParse(answer).data?.message ?? say('The server refused this change') }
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
