import {
  type Base,
  carryOut,
  due,
  emptyBase,
  idsFrom,
  isPicture,
  isRefusal,
  type KnownPerson,
  type Me,
  needsRecord,
  type Put,
  passesAll,
  type RawEdit,
  type Refusal,
  request,
  undoOf,
} from '@agent-tables/engine'
import { doAll } from './do-all.ts'
import { type BaseHost, type BaseView, type FileHome, newId } from './host.ts'
import { heldHere } from './local-file.ts'
import { NotDone } from './send.ts'
import { say, sayHeard } from './words/say.ts'

const nobody = (): Me => ({ id: 'p_me', name: say('You') })

/** A base without a server, for a page that keeps it somewhere itself. The content of files goes with the page. */
export class MemoryBase implements BaseHost {
  readonly #me: Me
  readonly #title: string
  readonly #changed: (base: Base) => void
  readonly #listeners = new Set<() => void>()
  #base: Base
  #revision = 0
  #done: readonly (readonly Put[])[] = []
  #undone: readonly (readonly Put[])[] = []
  #notices: BaseView['notices'] = []
  #view: BaseView
  constructor({
    base = emptyBase,
    title = 'Base',
    me = nobody(),
    people = [me],
    changed = () => undefined,
  }: {
    base?: Base
    title?: string
    me?: Me
    /** Who can be put in a person field. */
    people?: readonly KnownPerson[]
    changed?: (base: Base) => void
  } = {}) {
    this.#base = { ...base, people: Object.fromEntries(people.map((person) => [person.id, person])) }
    this.#title = title
    this.#me = me
    this.#changed = changed
    this.#view = this.#look()
  }
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  readonly view = (): BaseView => this.#view
  readonly loadPeople = async (): Promise<void> => undefined
  #look(): BaseView {
    return {
      id: 'a_memory',
      title: this.#title,
      base: this.#base,
      revision: this.#revision,
      role: 'owner',
      limited: false,
      me: this.#me,
      people: [],
      waiting: 0,
      connected: true,
      closed: undefined,
      canUndo: this.#done.length > 0,
      canRedo: this.#undone.length > 0,
      notices: this.#notices,
    }
  }
  #tell(): void {
    this.#view = this.#look()
    doAll(this.#listeners)
  }
  readonly say = (message: string): void => {
    this.#notices = [...this.#notices.slice(-3), { id: newId(), message: sayHeard(message) }]
    this.#tell()
  }
  readonly forget = (notice: string): void => {
    this.#notices = this.#notices.filter(({ id }) => id !== notice)
    this.#tell()
  }
  readonly #addresses = new Map<string, string>()
  readonly files: FileHome = {
    add: async (file) => {
      const here = await heldHere(file)
      if (isRefusal(here)) return here
      const { held, content } = here
      // The address belongs to this site, so what is no picture gets a type that nothing can run in.
      const type = isPicture(held) ? held.type : 'application/octet-stream'
      this.#addresses.set(held.id, URL.createObjectURL(new Blob([content], { type })))
      return held
    },
    address: ({ id }) => this.#addresses.get(id),
  }
  #context(byName: string) {
    return { id: idsFrom(newId()), by: this.#me.id, byName, isOwner: true, now: new Date().toISOString() }
  }
  readonly edit = (edits: readonly RawEdit[]): Refusal | undefined => {
    const before = this.#base,
      done = request(before, edits, this.#context(this.#me.name), 'owner')
    if (isRefusal(done)) return done
    let { base } = done
    const puts = [...done.puts]
    // Workflows run here too, but nothing is sent anywhere without a server.
    for (const one of due(before, base, { puts, via: 'web' })) {
      const ran = carryOut(base, one, this.#context(one.workflow.name))
      base = ran.base
      puts.push(...ran.puts)
    }
    this.#did(puts, base)
    return undefined
  }
  #did(puts: readonly Put[], base: Base): void {
    this.#done = [...this.#done, puts]
    this.#undone = []
    this.#keep(base)
  }
  readonly press = async (id: string, records: readonly string[]): Promise<void> => {
    const problem = this.#press(id, records)
    if (problem !== undefined) await Promise.reject(new NotDone({ status: 0, message: problem }))
  }
  /** Runs a workflow by hand, or gives the reason why not. */
  #press(id: string, records: readonly string[]): string | undefined {
    const workflow = this.#base.workflows[id],
      table = this.#base.tables[workflow?.table ?? '']
    if (workflow === undefined || table === undefined) return say('This workflow is gone')
    const isRight = (record: string) => {
      const row = table.records[record]
      return row !== undefined && passesAll(this.#base, table, row, workflow.filter)
    }
    if (records.length === 0 && needsRecord(workflow)) return say('Choose at least one record')
    if (!records.every(isRight)) return say('Not every record passes the rules of {name}', { name: workflow.name })
    const { base, puts, problem } = carryOut(this.#base, { workflow, records }, this.#context(workflow.name))
    if (problem === undefined && puts.length > 0) this.#did(puts, base)
    return problem
  }
  #keep(base: Base): void {
    this.#base = base
    this.#revision++
    const { people: _people, ...saved } = base
    doAll([() => this.#tell(), () => this.#changed(saved)])
  }
  readonly undo = async (): Promise<void> => this.#step('undo')
  readonly redo = async (): Promise<void> => this.#step('redo')
  #step(way: 'undo' | 'redo'): void {
    const puts = (way === 'undo' ? this.#done : this.#undone).at(-1)
    if (puts === undefined) return
    const back = undoOf(this.#base, { puts })
    if (isRefusal(back)) return
    if (way === 'undo') {
      this.#done = this.#done.slice(0, -1)
      this.#undone = [...this.#undone, back.puts]
    } else {
      this.#undone = this.#undone.slice(0, -1)
      this.#done = [...this.#done, back.puts]
    }
    this.#keep(back.base)
  }
}
