/** The thread that scripts run in. Each gets an engine of its own. */
import { parentPort } from 'node:worker_threads'
import type { ScriptAnswer } from '@agent-tables/engine'
import { newQuickJSWASMModule } from 'quickjs-emscripten'
import { runIn } from '../rules/script-engine.ts'
import type { ScriptAsked } from '../rules/scripts.ts'

parentPort?.on('message', (asked: ScriptAsked) => {
  void newQuickJSWASMModule()
    .then((engine) => runIn(engine, asked, () => performance.now()))
    .catch((): ScriptAnswer => ({ problem: 'It broke the engine that runs it' }))
    .then((answer) => parentPort?.postMessage(answer))
})
parentPort?.postMessage('ready')
