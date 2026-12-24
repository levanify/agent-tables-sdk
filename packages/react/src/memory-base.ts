import {
  type Base,
  due,
  editsOf,
  emptyBase,
  idsFrom,
  isRefusal,
  type Me,
  type Put,
  type RawEdit,
  type Refusal,
  request,
  undoOf,
} from '@agent-tables/engine'
import { type BaseHost, type BaseView, newId } from './host.ts'

const nobody: Me = { id: 'p_me', name: 'You' }

/** A base without a server, for a page that keeps it somewhere itself. */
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
    me = nobody,
    changed = () => undefined,
  }: { base?: Base; title?: string; me?: Me; changed?: (base: Base) => void } = {}) {
    this.#base = base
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
  #look(): BaseView {
    return {
      id: 'a_memory',
      title: this.#title,
      base: this.#base,
      revision: this.#revision,
      role: 'owner',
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
  #try(base: Base, edits: readonly RawEdit[], byName: string) {
    const context = { id: idsFrom(newId()), by: this.#me.id, byName, isOwner: true, now: new Date().toISOString() }
    return request(base, edits, context, 'owner')
  }
  readonly edit = (edits: readonly RawEdit[]): Refusal | undefined => {
    const before = this.#base,
      done = this.#try(before, edits, this.#me.name)
    if (isRefusal(done)) return done
    let { base } = done
    const puts = [...done.puts]
    // Workflows run here too, but nothing is sent anywhere without a server.
    for (const one of due(before, base, { puts, via: 'web' })) {
      const ran = this.#try(base, editsOf(base, one), one.workflow.name)
      if (isRefusal(ran)) continue
      base = ran.base
      puts.push(...ran.puts)
    }
    this.#done = [...this.#done, puts]
    this.#undone = []
    this.#keep(base)
    return undefined
  }
  #keep(base: Base): void {
    this.#base = base
    this.#revision++
    this.#tell()
    this.#changed(base)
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
