/** catalogue.json names everything that others use and the tests that prove it. Here it is compared with what there is. */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as engine from '@agent-tables/engine'
import { keeping, stored } from '@agent-tables/engine/schema'
import * as react from '@agent-tables/react'
import * as server from '@agent-tables/server'
import { Schema } from 'effect'
import { expect, test } from 'vitest'
import catalogue from '../../catalogue.json' with { type: 'json' }
import { stockroom } from '../../packages/server/src/stock.ts'
import { scripts } from '../package.json' with { type: 'json' }

/** A schema can be called too, but it says what something is. */
const functionsOf = (name: string, parts: object) =>
  Object.entries(parts).flatMap(([part, value]) =>
    typeof value === 'function' && !Schema.isSchema(value) ? [`${name} ${part}`] : [],
  )

test('every tool, address, panel, function and command is in the catalogue', async () => {
  const { copy } = await stockroom(),
    { app, agent, rpc, close } = await copy()
  const { tools } = stored(
    Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String, _meta: Schema.optional(keeping({})) })) }),
  )(await rpc(agent, 'tools/list'))
  const names = (list: typeof tools) => list.map(({ name }) => name).toSorted()
  expect(Object.keys(catalogue.tools).toSorted()).toEqual(names(tools))
  // A panel is called by the tool that opens it.
  expect(Object.keys(catalogue.panels)).toEqual(names(tools.filter(({ _meta }) => _meta?.ui !== undefined)))
  expect(Object.keys(catalogue.commands).toSorted()).toEqual(
    Object.keys(scripts)
      .map((name) => `pnpm ${name}`)
      .toSorted(),
  )
  const addresses = app.routes.flatMap(({ method, path }) =>
    method === 'ALL' && path !== '/mcp' ? [] : [`${method} ${path}`],
  )
  expect(Object.keys(catalogue.endpoints).toSorted()).toEqual([...new Set(addresses)].toSorted())
  expect(Object.keys(catalogue.functions).toSorted()).toEqual(
    [
      ...functionsOf('@agent-tables/engine', engine),
      ...functionsOf('@agent-tables/react', react),
      ...functionsOf('@agent-tables/server', server),
      ...engine.edits.map(({ name }) => `edit ${name}`),
      ...engine.formulaFunctions.map(({ name }) => `formula ${name}`),
    ].toSorted(),
  )
  await close()
})

test('every package has the version that the changelog begins with', () => {
  const root = resolve(import.meta.dirname, '../..'),
    read = (path: string) => readFileSync(join(root, path), 'utf8')
  // What is not released yet stands above it.
  const [, version] = /^(?:# Unreleased\n(?:(?!# ).*\n)*)?# (\d+\.\d+\.\d+)\n/.exec(read('CHANGELOG.md')) ?? []
  for (const path of ['.', 'app', 'packages/engine', 'packages/react', 'packages/server'])
    expect([path, JSON.parse(read(join(path, 'package.json'))).version]).toEqual([path, version])
})
