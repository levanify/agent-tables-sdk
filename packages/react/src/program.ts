import { useAtom, useAtomValue } from '@effect/atom-react'
import { Effect, Fiber } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import { useState } from 'react'

export type Update<Model, Message, Command = never> = (
  model: Model,
  message: Message,
) => readonly [Model, readonly Command[]]
/** Does what a command says. What comes of it is told as messages. */
export type CarryOut<Message, Command> = (command: Command, tell: (message: Message) => void) => Effect.Effect<void>

/**
 * A part of the page: what it knows, and messages that change it. Commands run beside it, and end when nobody shows
 * the part any more. What must not end then, such as an edit, has to go on by itself, as every promise does.
 */
export function program<Model, Message, Command = never>(
  start: Model,
  update: Update<Model, Message, Command>,
  carryOut: CarryOut<Message, Command> = () => Effect.void,
): Atom.Writable<Model, Message> {
  const running = new Set<Fiber.Fiber<void>>()
  const part: Atom.Writable<Model, Message> = Atom.writable(
    (get) => {
      get.addFinalizer(() => {
        for (const fiber of running) Effect.runFork(Fiber.interrupt(fiber))
      })
      return start
    },
    (now, message) => {
      const [model, commands] = update(now.get(part), message)
      now.setSelf(model)
      for (const command of commands) {
        const fiber = Effect.runFork(carryOut(command, (next) => now.set(part, next)))
        running.add(fiber)
        fiber.addObserver(() => running.delete(fiber))
      }
    },
  )
  return part
}
/** A part that only its component knows. It starts with what `make` gives the first time. */
export function useProgram<Model, Message>(
  make: () => Atom.Writable<Model, Message>,
): readonly [Model, (message: Message) => void] {
  const [part] = useState(make)
  return useAtom(part)
}

const life = () =>
  Atom.make((get) => {
    const over = new AbortController()
    get.addFinalizer(() => over.abort())
    return (work: Effect.Effect<void>): void => void Effect.runFork(work, { signal: over.signal })
  })
/** Runs something beside the component, for as long as it is shown. */
export function useBeside(): (work: Effect.Effect<void>) => void {
  const [mine] = useState(life)
  return useAtomValue(mine)
}
