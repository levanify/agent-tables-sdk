import {
  type Base,
  emptyBase,
  idsFrom,
  isRefusal,
  type RawEdit,
  request,
  scopeOf,
  type Workflow,
} from '@agent-tables/engine'
import type { BaseHost, BaseView } from '@agent-tables/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { WorkflowScreen } from '../../../packages/react/src/editor/screens/workflow.tsx'
import { AppEditor } from '../../../packages/react/src/editor/screens/workflow-app.tsx'
import type { Secrets } from '../../../packages/react/src/host.ts'
import { Resource } from '../../../packages/react/src/resource.ts'

function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const context = { id: idsFrom('steps'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' },
    done = request(base, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const branch = (...yes: readonly object[]) => ({ kind: 'if', text: '1', is: '1', yes, no: [] })
const withSteps = (...steps: readonly object[]): Base =>
  made(
    emptyBase,
    { edit: 'addTable', id: 't_deals', name: 'Deals', fields: [{ id: 'f_name', name: 'Name', kind: 'text' }] },
    { edit: 'addWorkflow', id: 'w_1', name: 'W', table: 'Deals', when: 'pressed', steps },
  )
const kept: Secrets = {
  webhooks: [],
  headers: [],
  connections: [{ name: 'Sales', app: 'slack', host: 'hooks.example.com' }],
}
const host = (parts: Partial<BaseHost> = {}): BaseHost => ({
  subscribe: () => () => undefined,
  view: () => {
    throw new Error('Not needed')
  },
  edit: () => undefined,
  loadPeople: async () => undefined,
  undo: async () => undefined,
  redo: async () => undefined,
  say: () => undefined,
  forget: () => undefined,
  secrets: async () => kept,
  setConnection: async () => undefined,
  removeConnection: async () => undefined,
  ...parts,
})
const view = (base: Base): BaseView => ({
  id: 'a_1',
  title: 'Base',
  base,
  revision: 1,
  role: 'owner',
  limited: false,
  me: { id: 'u_ann', name: 'Ann' },
  people: [],
  waiting: 0,
  connected: true,
  closed: undefined,
  canUndo: false,
  canRedo: false,
  notices: [],
})
const workflowOf = (base: Base): Workflow => {
  const one = base.workflows.w_1
  if (one === undefined) throw new Error('No workflow')
  return one
}
const show = (base: Base, parts?: Partial<BaseHost>) =>
  renderToStaticMarkup(
    createElement(WorkflowScreen, {
      host: host(parts),
      act: () => true,
      now: view(base),
      workflow: workflowOf(base),
    }),
  )

test('an email step says when the server has no mail set up', () => {
  const base = withSteps({ kind: 'email', to: 'a@example.com', subject: 'About {Name}', text: 'Hi' })
  expect(show(base)).toContain('This server has no mail set up')
  const page = show(base, { canMail: true })
  expect(page).not.toContain('no mail set up')
  expect(page).toContain('value="About {Name}"')
})
test('a script step shows its values and code, and later steps can pick what it gave', () => {
  const page = show(
    withSteps(
      { id: 's_js', kind: 'script', input: { who: '{Name}' }, code: 'output = input.who' },
      { kind: 'comment', text: '{s_js.output.a}' },
    ),
  )
  for (const part of ['value="who"', 'output = input.who</textarea>', 'value="s_js.output"', 'The output of step 1'])
    expect(page).toContain(part)
})
test('steps go into each other three deep, and the last ones take no more', () => {
  const page = show(withSteps(branch(branch(branch({ kind: 'comment', text: 'Deep' })))))
  expect(page).toContain('Deep')
  expect(page.match(/aria-label="1\. If"/g)).toHaveLength(3)
})
test('a step for another service offers its connections and names the host to allow', async () => {
  const base = withSteps({ kind: 'app', app: 'slack', connection: 'sales', fields: { text: 'New: {Name}' } }),
    [step] = workflowOf(base).steps,
    resource = new Resource(async () => kept)
  await resource.refresh()
  if (step?.kind !== 'app') throw new Error('No step')
  const page = (sendTo: readonly string[]) =>
    renderToStaticMarkup(
      createElement(AppEditor, {
        host: host({ sendTo }),
        kept: resource,
        scope: scopeOf(base, workflowOf(base)),
        names: new Map(),
        step,
        change: () => undefined,
      }),
    )
  expect(page([])).toContain('Whoever runs it can add hooks.example.com to SEND_TO')
  expect(page(['hooks.example.com'])).not.toContain('SEND_TO')
  expect(page([])).toContain('<option selected="">Sales</option>')
  expect(page([])).toMatch(/Webhook URL<input[^>]*type="password"/)
})
