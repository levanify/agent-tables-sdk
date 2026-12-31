import { Effect, ManagedRuntime } from 'effect'
import { expect, test } from 'vitest'
import { closing } from '../test-server.ts'
import { answersFrom, Scripts } from './scripts.ts'

test('a script has no way out and cannot hold up the server, however it goes about it', async () => {
  const runtime = ManagedRuntime.make(Scripts.layer)
  closing.push(() => runtime.dispose())
  const run = (code: string, input = {}) =>
    runtime.runPromise(Effect.flatMap(Scripts, (scripts) => scripts.run({ code, input })))
  expect(
    await run(
      'output = ["fetch","process","require","std","os","setTimeout","XMLHttpRequest","WebAssembly"].filter((n) => n in globalThis)',
    ),
  ).toEqual({ output: [] })
  expect(await run('import("node:fs").then((m) => { output = "in" }, () => { output = "out" })')).toEqual({
    output: 'out',
  })
  expect(await run('output = this.constructor.constructor("return typeof process")()')).toEqual({ output: 'undefined' })
  expect(await run('globalThis.left = 1; Array.prototype.map = null; output = 1')).toEqual({ output: 1 })
  expect(await run('output = [typeof left, typeof [].map]')).toEqual({ output: ['undefined', 'function'] })

  let longest = 0,
    last = performance.now()
  const ticking = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }, 5)
  closing.push(() => clearInterval(ticking))
  const slow = /took longer than a second/
  expect(await run('while (true) {}')).toEqual({ problem: expect.stringMatching(slow) })
  expect(await run('/^(a+)+$/.test("a".repeat(40) + "b")')).toEqual({ problem: expect.stringMatching(slow) })
  expect(await run('[].indexOf.call({length: 2 ** 53 - 1}, 1)')).toEqual({ problem: expect.stringMatching(slow) })
  // Whichever limit it meets first.
  expect(await run('const again = () => Promise.resolve().then(again); again()')).toHaveProperty('problem')
  // Each of them took a second somewhere else.
  expect(longest).toBeLessThan(900)
  expect(await run('const a = []; for (;;) a.push(new Array(10_000).fill(a.length))')).toHaveProperty('problem')
  expect(await run('const f = () => f(); f()')).toEqual({ problem: expect.stringMatching(/^Line 1: .*stack/) })
  expect(await run('output = "x".repeat(200_000)')).toEqual({ problem: 'The output is larger than 100 kB' })
  expect(await run('output = {}; output.me = output')).toHaveProperty('problem')
  expect(await run('(async () => {\n  await null\n  throw new Error("lost")\n})()')).toEqual({
    problem: 'Line 3: Error: lost',
  })
  expect(await run('(async () => { output = await Promise.resolve(3) })()')).toEqual({ output: 3 })
  expect(await run('new Promise(() => {})')).toEqual({ problem: 'It waits for something that never comes' })
  expect(await run('let a = ;')).toEqual({ problem: expect.stringMatching(/^Line 1: SyntaxError/) })
  expect(await run('output = input.a', { a: '</script>\u2028`' })).toEqual({ output: '</script>\u2028`' })
}, 30_000)
test('all scripts of one run together have a limit', async () => {
  const runtime = ManagedRuntime.make(Scripts.layer)
  closing.push(() => runtime.dispose())
  const answers = answersFrom(await runtime.runPromise(Scripts))
  const wants = Array.from({ length: 9 }, (_, at) => ({ code: `/* ${at} */ while (true) {}`, input: null }))
  await runtime.runPromise(answers.find(wants))
  expect(answers.answer(wants[8] ?? { code: '', input: null })).toEqual({
    problem: 'The scripts of one run take at most 5 seconds together',
  })
}, 30_000)
