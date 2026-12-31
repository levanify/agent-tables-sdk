import type { Base, Change, LiveEvent, PersonHere, Role, Waiting } from '@agent-tables/engine'
import type { BaseView } from './host.ts'
import { say, sayHeard } from './words/say.ts'

type Way = 'undo' | 'redo'
/** An undo or redo that somebody asked for. */
interface Step {
  readonly way: Way
  readonly changeId: string
}
/** The base as the server gives it when it is loaded. */
export interface Loaded {
  readonly title: string
  readonly base: Base
  readonly revision: number
  readonly role: Role
  readonly limited: boolean
}
/** Everything a page knows about the way of its edits. How the base looks with them is worked out in the copy. */
export interface Model {
  readonly title: string
  readonly role: Role
  readonly limited: boolean
  /** The last change that the copy has. */
  readonly revision: number
  /** The edits that the server does not have yet, as far as the page knows. The first one is sent first. */
  readonly waiting: readonly Waiting[]
  /** The edit that was sent last. After its answer it still waits for the changes of others that were first. */
  readonly sending: { readonly changeId: string; readonly isAnswered: boolean } | undefined
  /** Changes that came before one that is still on its way, by their revision. */
  readonly early: Readonly<Record<number, Change>>
  /** The base has to be at least at this revision before changes are taken again. */
  readonly anew: number | undefined
  /** What this page did and can undo, the last one last. */
  readonly done: readonly string[]
  readonly undone: readonly string[]
  /** They are done one after another, each after all edits before it. */
  readonly steps: readonly Step[]
  /** What the first step undoes, once it is sent. */
  readonly undoes: string | undefined
  readonly people: readonly PersonHere[]
  readonly watching: BaseView['watching']
  readonly notices: BaseView['notices']
  readonly connected: boolean
  readonly isLineOpen: boolean
  readonly closed: BaseView['closed']
  /** The page shows something else now. What was written before is still sent. */
  readonly hasLeft: boolean
}
export type Message =
  | { readonly is: 'edited'; readonly edit: Waiting }
  | { readonly is: 'saved'; readonly changeId: string; readonly change: Change }
  /** `notice` is the ID for what is said about it. */
  | { readonly is: 'refused'; readonly changeId: string; readonly why: string; readonly notice: string }
  | { readonly is: 'step'; readonly way: Way; readonly changeId: string }
  | { readonly is: 'stepped'; readonly change: Change }
  | { readonly is: 'step refused'; readonly why: string; readonly notice: string }
  | { readonly is: 'brought back'; readonly change: Change }
  /** The base was closed before there was an answer. */
  | { readonly is: 'given up'; readonly what: 'send' | 'step' }
  /** A request got no answer, or one that says to wait. */
  | { readonly is: 'not reached' }
  | { readonly is: 'line opened' }
  /** `isOver` if the browser does not try again by itself. */
  | { readonly is: 'line lost'; readonly isOver: boolean }
  | { readonly is: 'looked'; readonly status: number | undefined }
  | { readonly is: 'heard'; readonly event: LiveEvent }
  | { readonly is: 'loaded'; readonly now: Loaded }
  | { readonly is: 'people known'; readonly people: NonNullable<Base['people']> }
  | { readonly is: 'said'; readonly notice: string; readonly message: string }
  | { readonly is: 'forget'; readonly notice: string }
  | { readonly is: 'signed out' }
  | { readonly is: 'left' }
/** What the copy of the base has to do, at once and in this order. */
export type CopyCommand =
  | { readonly do: 'take'; readonly change: Change }
  | { readonly do: 'drop'; readonly changeId: string }
  | { readonly do: 'anew'; readonly now: Loaded }
  | { readonly do: 'may'; readonly role: Role; readonly limited: boolean }
  | { readonly do: 'know'; readonly people: NonNullable<Base['people']> }
const forCopy: ReadonlySet<string> = new Set<CopyCommand['do']>(['take', 'drop', 'anew', 'may', 'know'])
export const isForCopy = (command: Command): command is CopyCommand => forCopy.has(command.do)
export type Command =
  | CopyCommand
  /** Sends the edit until there is an answer. The server does it once, however often it comes. */
  | { readonly do: 'send'; readonly edit: Waiting }
  | { readonly do: 'step'; readonly changeId: string; readonly undoes: string }
  | { readonly do: 'listen'; readonly after: number }
  /** Looks after a while whether the base is still there. */
  | { readonly do: 'look later' }
  | { readonly do: 'hang up' }
  | { readonly do: 'load' }
  /** Asks who has the base if somebody is not known. */
  | { readonly do: 'meet'; readonly people: readonly string[] }
  | { readonly do: 'tell' }
  | { readonly do: 'look at ai' }

type Next = readonly [Model, readonly Command[]]

export const modelOf = ({ title, role, limited, revision }: Omit<Loaded, 'base'>): Model => ({
  ...{ title, role, limited, revision },
  ...{
    waiting: [],
    sending: undefined,
    early: {},
    anew: undefined,
    done: [],
    undone: [],
    steps: [],
    undoes: undefined,
  },
  ...{
    people: [],
    watching: undefined,
    notices: [],
    connected: true,
    isLineOpen: false,
    closed: undefined,
    hasLeft: false,
  },
})

export const update = (model: Model, message: Message): Next => goOn(react(model, message))

/** Whether nothing more may be written. */
export const isOver = ({ closed, hasLeft }: Model): boolean => closed !== undefined || hasLeft

/** Sends what is next, if nothing else is on its way. That goes on after the page has left the base. */
function goOn([model, commands]: Next): Next {
  const { sending, closed, hasLeft } = model
  if (sending?.isAnswered === true) {
    const { changeId } = sending,
      next = { ...model, sending: undefined }
    if (closed !== undefined || !model.waiting.some((one) => one.changeId === changeId)) return goOn([next, commands])
    // Nobody hears the changes of others any more, so there is nothing to wait for.
    return hasLeft ? goOn([drop(next, changeId), [...commands, { do: 'drop', changeId }]]) : [model, commands]
  }
  if (closed !== undefined) {
    // What has no answer yet gets one, or is given up. What waits stays to be read.
    const steps = model.undoes === undefined && sending === undefined ? [] : model.steps
    return [{ ...model, steps }, commands]
  }
  if (sending !== undefined) return [model, commands]
  const edit = model.waiting[0]
  if (edit !== undefined)
    return [{ ...model, sending: { changeId: edit.changeId, isAnswered: false } }, [...commands, { do: 'send', edit }]]
  const [step, ...steps] = model.steps
  if (step === undefined || model.undoes !== undefined) return [model, commands]
  const undoes = listOf(model, step.way).at(-1)
  if (undoes === undefined) return goOn([{ ...model, steps }, commands])
  return [{ ...model, undoes }, [...commands, { do: 'step', changeId: step.changeId, undoes }]]
}
const listOf = (model: Model, way: Way) => (way === 'undo' ? model.done : model.undone)

function react(model: Model, message: Message): Next {
  switch (message.is) {
    case 'edited':
      return [{ ...model, waiting: [...model.waiting, message.edit], undone: [] }, []]
    case 'saved': {
      const { change, changeId } = message
      return receive(
        { ...reached(model), done: [...model.done, change.id], sending: { changeId, isAnswered: true } },
        change,
      )
    }
    case 'refused': {
      const { changeId, why, notice } = message,
        change = model.waiting.find((one) => one.changeId === changeId)?.says ?? ''
      return [
        noticed(drop({ ...reached(model), sending: undefined }, changeId), {
          id: notice,
          message: say('“{change}” was taken back. {problem}', { change, problem: why }),
        }),
        [{ do: 'drop', changeId }],
      ]
    }
    case 'step':
      return [
        !isOver(model)
          ? { ...model, steps: [...model.steps, { way: message.way, changeId: message.changeId }] }
          : model,
        [],
      ]
    case 'stepped': {
      const way = model.steps[0]?.way,
        next = stepOver(reached(model))
      // Redo undoes the undo, so both are changes like any other and everybody sees them.
      return receive(
        way === 'undo'
          ? { ...next, undone: [...next.undone, message.change.id] }
          : { ...next, done: [...next.done, message.change.id] },
        message.change,
      )
    }
    case 'step refused':
      return [noticed(stepOver(reached(model)), { id: message.notice, message: message.why }), []]
    case 'brought back':
      return receive({ ...model, done: [...model.done, message.change.id], undone: [] }, message.change)
    case 'given up':
      return [message.what === 'send' ? { ...model, sending: undefined } : stepGone(model), []]
    case 'not reached':
      return [{ ...model, connected: false }, []]
    case 'line opened':
      return [{ ...model, connected: true, isLineOpen: true }, [{ do: 'look at ai' }]]
    case 'line lost':
      // The browser tries again by itself, but not after an answer such as 401 or 502.
      return [
        { ...model, connected: false, isLineOpen: false },
        message.isOver && !isOver(model) ? [{ do: 'look later' }] : [],
      ]
    case 'looked':
      if (isOver(model)) return [model, []]
      if (message.status === 401) return end(model, 'signed_out')
      if (message.status === 404) return end(model, 'no_access')
      return [model, [{ do: 'listen', after: model.revision }]]
    case 'heard':
      return hear(model, message.event)
    case 'loaded':
      return loaded(model, message.now)
    case 'people known':
      return [model, !isOver(model) ? [{ do: 'know', people: message.people }] : []]
    case 'said':
      return [noticed(model, { id: message.notice, message: message.message }), []]
    case 'forget':
      return [{ ...model, notices: model.notices.filter(({ id }) => id !== message.notice) }, []]
    case 'signed out':
      return end(model, 'signed_out')
    case 'left':
      return [{ ...model, hasLeft: true }, [{ do: 'hang up' }]]
  }
}
/** After an answer the page is connected again, unless it still hears nothing. */
const reached = (model: Model): Model => ({ ...model, connected: model.connected || model.isLineOpen })
const noticed = (model: Model, notice: Model['notices'][number]): Model => ({
  ...model,
  notices: [...model.notices.slice(-3), { id: notice.id, message: sayHeard(notice.message) }],
})
const drop = (model: Model, changeId: string): Model => ({
  ...model,
  waiting: model.waiting.filter((one) => one.changeId !== changeId),
})
const stepGone = (model: Model): Model => ({ ...model, steps: model.steps.slice(1), undoes: undefined })
/** The first step is over, and what it undid can not be undone again. */
function stepOver(model: Model): Model {
  const without = (ids: readonly string[]) => ids.filter((id) => id !== model.undoes)
  return { ...stepGone(model), done: without(model.done), undone: without(model.undone) }
}
const end = (model: Model, closed: NonNullable<Model['closed']>): Next => [{ ...model, closed }, [{ do: 'hang up' }]]

function receive(model: Model, change: Change): Next {
  const { changeId, revision } = change
  // It came along when the base was loaded again.
  if (revision <= model.revision) return [drop(model, changeId), [{ do: 'drop', changeId }]]
  return takeEarly({ ...model, early: { ...model.early, [revision]: change } }, [])
}
/** Takes what is next in order, and leaves the rest until what comes before it is here. */
function takeEarly(model: Model, commands: readonly Command[]): Next {
  const revision = model.revision + 1,
    change = model.early[revision]
  if (model.anew !== undefined || change === undefined) return [model, commands]
  const { [revision]: _taken, ...early } = model.early
  return takeEarly({ ...drop(model, change.changeId), early, revision }, [...commands, { do: 'take', change }])
}
/** Loads the base again, because what this person sees of it is another part now. Edits that wait stay. */
const loadAnew = (model: Model, revision: number): Next => [
  { ...model, anew: Math.max(revision, model.anew ?? 0) },
  model.anew === undefined ? [{ do: 'load' }] : [],
]
function loaded(model: Model, now: Loaded): Next {
  if (isOver(model)) return [model, []]
  // It is from before what made the page load it.
  if (now.revision < (model.anew ?? 0)) return [model, [{ do: 'load' }]]
  const { title, role, limited, revision } = now,
    known = Object.values(model.early).filter((change) => change.revision <= revision),
    next = known.reduce((so, { changeId }) => drop(so, changeId), model),
    early = Object.fromEntries(Object.entries(model.early).filter(([at]) => Number(at) > revision))
  return takeEarly({ ...next, title, role, limited, revision, early, anew: undefined }, [
    { do: 'anew', now },
    ...known.map(({ changeId }): Command => ({ do: 'drop', changeId })),
  ])
}
function hear(model: Model, event: LiveEvent): Next {
  switch (event.kind) {
    case 'changed':
      return receive(model, event.change)
    case 'anew':
      return loadAnew(model, event.revision)
    case 'people':
      return [{ ...model, people: event.people }, [{ do: 'meet', people: event.people.map(({ id }) => id) }]]
    case 'base': {
      const { role, limited, title } = event,
        isOther = role !== model.role || limited !== model.limited
      if (isOther && (limited || model.limited)) return loadAnew({ ...model, title }, model.revision)
      return [{ ...model, title, role, limited }, [{ do: 'may', role, limited }]]
    }
    case 'watching':
      return [{ ...model, watching: new Set(event.records) }, []]
    case 'inbox':
      return [model, [{ do: 'tell' }]]
    case 'ai':
      return [model, [{ do: 'look at ai' }]]
    case 'closed':
      return end(model, event.why)
  }
}
