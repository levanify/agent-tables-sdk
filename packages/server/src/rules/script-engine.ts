/** Runs one script in an engine made for it alone. It calculates, and reaches nothing outside of itself. */
import type { ScriptAnswer } from '@agent-tables/engine'
import type { QuickJSWASMModule } from 'quickjs-emscripten'
import { mostTime, type ScriptAsked } from './scripts.ts'
import { jsonIn } from './sending.ts'

const mostMemory = 32 * 1024 * 1024,
  mostStack = 256 * 1024,
  /** In letters of JSON. */
  mostOutput = 100_000,
  tooSlow = 'It took longer than a second'

/** What went wrong, with the line in the script. */
function problemIn(error: unknown): string {
  if (typeof error !== 'object' || error === null) return String(error).slice(0, 500)
  const { name = 'Error', message = '', stack = '' } = error as Readonly<Record<string, unknown>>
  const line = /\bscript:(\d+)/.exec(String(stack))?.[1],
    says =
      message === 'interrupted'
        ? tooSlow
        : message === 'out of memory'
          ? 'It needed too much memory'
          : `${name}: ${message}`
  return `${line === undefined ? '' : `Line ${line}: `}${says}`.slice(0, 500)
}
/**
 * Runs a script by itself, in an engine made for it alone. It finds the language and `input`, and nothing of Node,
 * the network, files or the scripts before it. `now` is any clock that counts milliseconds.
 */
export function runIn(engine: QuickJSWASMModule, { code, input }: ScriptAsked, now: () => number): ScriptAnswer {
  const runtime = engine.newRuntime()
  runtime.setMemoryLimit(mostMemory)
  runtime.setMaxStackSize(mostStack)
  const until = now() + mostTime
  runtime.setInterruptHandler(() => now() > until)
  const vm = runtime.newContext(),
    text = vm.newString(input)
  vm.setProp(vm.global, 'input', text)
  const start = vm.evalCode('input = JSON.parse(input); globalThis.output = null', 'start')
  if (start.error !== undefined) return { problem: 'The values do not fit into its memory' }
  const ran = vm.evalCode(code, 'script')
  if (ran.error !== undefined) return { problem: problemIn(vm.dump(ran.error)) }
  // What promises still have to do. A script that ends in one, as an async function does, has to see it through.
  const later = runtime.executePendingJobs()
  if (later.error !== undefined) return { problem: problemIn(later.error.context.dump(later.error)) }
  if (now() >= until) return { problem: tooSlow }
  const end = vm.getPromiseState(ran.value)
  if (end.type === 'rejected') return { problem: problemIn(vm.dump(end.error)) }
  if (end.type === 'pending') return { problem: 'It waits for something that never comes' }
  const out = vm.evalCode('JSON.stringify(output) ?? "null"', 'output')
  if (out.error !== undefined) return { problem: `The output does not fit into JSON. ${problemIn(vm.dump(out.error))}` }
  const said: unknown = vm.dump(out.value)
  if (typeof said !== 'string') return { problem: 'The output does not fit into JSON' }
  if (said.length > mostOutput) return { problem: `The output is larger than ${mostOutput / 1_000} kB` }
  return { output: jsonIn(said) }
}
