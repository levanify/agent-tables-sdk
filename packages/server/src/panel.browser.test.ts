/** The panel beside a chat, in a real browser with a stand-in for the chat app. */
import { showPanel, type ToolCall } from '@agent-kit/product/testing'
import { type Browser, chromium, type FrameLocator, type Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { panel } from './panel.ts'
import { type Answer, stockroom } from './stock.ts'

type Result = {
  structuredContent?: object
  isError?: boolean
  content: { type: 'text'; text: string }[]
  _meta?: object
}
type Tools = Record<string, (given: Answer) => Result | 'lost'>
function known(tools: Tools, name: string) {
  const found = tools[name]
  if (found === undefined) throw new Error(`Unexpected call of ${name}`)
  return found
}
const say = (value: unknown, isError = false): Result => ({
  isError,
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  _meta: {
    kit: {
      writable: true,
      ...(/^Refused \((invalid|too_large|changed_since)\)/.test(String(value)) && { refused: 'request' }),
    },
  },
})
/** What Agent Kit says when the answer of a product got lost. */
const unconfirmed: Result = {
  isError: true,
  content: [{ type: 'text', text: 'Product did not confirm the result.' }],
  _meta: { kit: { unconfirmed: true } },
}

let browser: Browser
beforeAll(async () => {
  const { CHROMIUM } = process.env
  browser = await chromium.launch(CHROMIUM ? { executablePath: CHROMIUM } : { channel: 'chrome' })
})
afterAll(() => browser.close())

/** Shows the panel as the chat app does, and fails on any error in it. */
async function show(
  { args, callTool }: { args: object; callTool: (call: ToolCall) => unknown },
  check: (frame: FrameLocator, tab: Page) => Promise<void>,
  /** `isInline`: the chat gives it the height that it asks for. `isStill`: time stands still unless the test moves it. */
  { isInline = false, isStill = false } = {},
) {
  const tab = await browser.newPage()
  try {
    if (isStill) await tab.clock.install()
    tab.setDefaultTimeout(20_000)
    const errors: string[] = []
    tab.on('pageerror', (error) => errors.push(error.message))
    await showPanel(tab, {
      ...{ html: panel.contents.text, args: { ...args }, callTool, inline: isInline },
      result: await callTool({ name: 'read_base', arguments: { ...args } }),
    })
    await check(tab.frameLocator('iframe'), tab)
    expect(errors).toEqual([])
  } finally {
    await tab.close()
  }
}
const open = (
  tools: Tools,
  check: (frame: FrameLocator, tab: Page) => Promise<void>,
  how?: { isInline?: boolean; isStill?: boolean },
) => show({ args: { base: 'a_1' }, callTool: ({ name, arguments: given }) => known(tools, name)(given) }, check, how)
/** One base with a text and a formula, kept the way Agent Tables keeps it. */
function base() {
  let revision = 1,
    name = 'First'
  const saved = new Map<string, object>()
  const state = {
    changeIds: [] as string[],
    /** Runs before a tool, and may answer in its place. */
    instead: {} as Record<string, () => Result | 'lost' | undefined>,
    /** Loses the reply of the next edit, after saving it. */
    loseReply: false,
    get name() {
      return name
    },
    get revision() {
      return revision
    },
  }
  const tools: Tools = {
    read_base: () =>
      state.instead.read?.() ??
      say({
        title: 'Orders',
        yourRole: 'editor',
        mayEdit: true,
        revision,
        tables: [
          {
            id: 't_1',
            name: 'Orders',
            fields: [
              { id: 'f_1', name: 'Name', kind: 'text' },
              { id: 'f_2', name: 'Twice', kind: 'formula', workedOut: true },
            ],
            views: [{ id: 'v_1', name: 'All', kind: 'grid' }],
          },
        ],
      }),
    read_records: () =>
      state.instead.records?.() ??
      say({
        revision,
        count: 1,
        records: [{ id: 'r_1', values: { Name: name, Twice: 10 } }],
      }),
    edit_base: (args: Answer) => {
      state.changeIds.push(args.changeId)
      const instead = state.instead.edit?.()
      if (instead) return instead
      const before = saved.get(args.changeId)
      if (before) return say(before)
      if (args.revision !== revision)
        return say('Refused (changed_since): Somebody changed this in the meantime. Look at it again first', true)
      name = args.edits[0].records[0].values.f_1
      const done = { revision: ++revision, change: `h_${revision}` }
      saved.set(args.changeId, done)
      if (!state.loseReply) return say(done)
      state.loseReply = false
      return unconfirmed
    },
  }
  return { state, tools }
}
const cell = (frame: FrameLocator, name: string) => frame.getByRole('button', { name })
async function type(frame: FrameLocator, value: string) {
  await cell(frame, 'Name First').click()
  await frame.getByLabel('New value for Name').fill(value)
}
const save = (frame: FrameLocator) => frame.getByRole('button', { name: 'Save', exact: true }).click()

test.concurrent('After a lost reply the text is still there, and saving again changes nothing twice', async () => {
  const { state, tools } = base()
  state.loseReply = true
  await open(tools, async (frame) => {
    await type(frame, 'Second')
    await save(frame)
    await frame.getByText(/did not confirm/).waitFor()
    expect(await frame.getByLabel('New value for Name').inputValue()).toBe('Second')
    await save(frame)
    await cell(frame, 'Name Second').waitFor()
    expect(state.changeIds.length).toBe(2)
    expect(state.changeIds[0]).toBe(state.changeIds[1])
    expect(state.revision).toBe(2)
  })
})

test.concurrent('Saving again changes nothing twice in a chat that hands over only the text of an answer', async () => {
  const { state, tools } = base()
  state.loseReply = true
  const edit = known(tools, 'edit_base')
  tools.edit_base = (given) => {
    const answer = edit(given)
    return answer === 'lost'
      ? { isError: true, content: unconfirmed.content }
      : { isError: answer.isError === true, content: answer.content }
  }
  await open(tools, async (frame) => {
    await type(frame, 'Mine')
    await save(frame)
    await frame.getByText(/did not confirm/).waitFor()
    await save(frame)
    await cell(frame, 'Name Mine').waitFor()
    expect(new Set(state.changeIds).size).toBe(1)
  })
})

test.concurrent('A refused value can be corrected, and then counts as another change', async () => {
  const { state, tools } = base()
  state.instead.edit = () => say('Refused (invalid): Name takes 5 letters at most', true)
  await open(tools, async (frame) => {
    await type(frame, 'Too long')
    await save(frame)
    await frame.getByText(/5 letters at most/).waitFor()
    delete state.instead.edit
    await frame.getByLabel('New value for Name').fill('Short')
    await save(frame)
    await cell(frame, 'Name Short').waitFor()
    expect(state.changeIds[0]).not.toBe(state.changeIds[1])
  })
})

test.concurrent('After a conflict, refreshing shows the newer value next to what was typed', async () => {
  const { state, tools } = base()
  await open(tools, async (frame) => {
    await type(frame, 'Mine')
    tools.edit_base?.({
      changeId: 'other',
      revision: state.revision,
      edits: [{ records: [{ values: { f_1: 'Theirs' } }] }],
    })
    await save(frame)
    await frame.getByText(/changed this in the meantime/).waitFor()
    await frame.getByRole('button', { name: 'Refresh' }).click()
    await cell(frame, 'Name Theirs').waitFor()
    await frame.getByText('Not saved: Mine').waitFor()
    expect(state.name).toBe('Theirs')
  })
})

test.concurrent('Losing access clears the table while somebody is typing, and hands back what they typed', async () => {
  const { state, tools } = base()
  await open(tools, async (frame) => {
    await type(frame, 'My own words')
    state.instead.read = () => 'lost'
    await cell(frame, 'Name First').waitFor({ state: 'detached' })
    await frame.getByText('My own words').waitFor()
  })
})

test.concurrent('Typing is not interrupted by the regular check', async () => {
  const { tools } = base()
  await open(tools, async (frame, tab) => {
    await type(frame, 'Slowly ')
    await tab.waitForTimeout(6_500)
    await tab.keyboard.type('typed')
    expect(await frame.getByLabel('New value for Name').inputValue()).toBe('Slowly typed')
  })
})

test.concurrent('A table nobody touches is read less and less, and not at all while it is out of sight', async () => {
  const { tools } = base()
  let reads = 0
  const read = known(tools, 'read_base')
  tools.read_base = (given) => {
    reads++
    return read(given)
  }
  const minute = async (tab: Page) => {
    const before = reads
    for (let s = 0; s < 60; s++) await tab.clock.runFor(1_000)
    return reads - before
  }
  await open(
    tools,
    async (frame, tab) => {
      await cell(frame, 'Name First').waitFor()
      expect(await minute(tab)).toBeLessThanOrEqual(5)
      expect(await minute(tab)).toBeLessThanOrEqual(2)
      await tab.evaluate(() => {
        document.querySelector('iframe')?.style.setProperty('margin-top', '5000px')
      })
      // The browser itself tells the panel, in real time.
      await tab.waitForTimeout(300)
      expect(await minute(tab)).toBe(0)
      const before = reads
      await tab.evaluate(() => {
        document.querySelector('iframe')?.style.setProperty('margin-top', '0')
      })
      for (let i = 0; i < 40 && reads === before; i++) await tab.waitForTimeout(50)
      expect(reads).toBe(before + 1)
    },
    { isStill: true },
  )
})

test.concurrent('A table comes back by itself after a short outage', async () => {
  const { state, tools } = base()
  await open(tools, async (frame) => {
    await cell(frame, 'Name First').waitFor()
    state.instead.read = () => 'lost'
    await cell(frame, 'Name First').waitFor({ state: 'detached' })
    delete state.instead.read
    await cell(frame, 'Name First').waitFor()
  })
})

test.concurrent('After an outage the warning goes away by itself', async () => {
  const { state, tools } = base()
  await open(tools, async (frame) => {
    await cell(frame, 'Name First').waitFor()
    state.instead.read = () => unconfirmed
    await frame.getByText(/did not confirm/).waitFor()
    delete state.instead.read
    await frame.getByText('1 records · Revision 1').waitFor()
    expect(await frame.getByText(/did not confirm/).count()).toBe(0)
  })
})

test.concurrent('Rows have room when the chat fits the panel to its content', async () => {
  const seen = (frame: FrameLocator, name: string) =>
    cell(frame, name).evaluate((node) => {
      const box = node.getBoundingClientRect()
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height - 3)
      return box.height > 8 && node.contains(top)
    })
  const { tools } = base()
  await open(
    tools,
    async (frame, tab) => {
      await cell(frame, 'Name First').waitFor()
      await tab.waitForTimeout(500)
      expect(await seen(frame, 'Name First')).toBe(true)
    },
    { isInline: true },
  )
})

test.concurrent('One slow answer does not clear a table that is open', async () => {
  const { state, tools } = base()
  let asked = 0
  await open(tools, async (frame, tab) => {
    await cell(frame, 'Name First').waitFor()
    state.instead.read = () => {
      asked++
      return unconfirmed
    }
    while (!asked) await tab.waitForTimeout(100)
    await tab.waitForTimeout(200)
    expect(await cell(frame, 'Name First').count()).toBe(1)
  })
})

test.concurrent('A value that is worked out shows without a way to change it', async () => {
  const { tools } = base()
  await open(tools, async (frame) => {
    await cell(frame, 'Twice 10').click()
    await frame.locator('#work p', { hasText: '10' }).waitFor()
    expect(await frame.getByLabel('New value for Twice').count()).toBe(0)
  })
})

test.concurrent('it reads and changes a real base, for whoever may', async () => {
  const room = await stockroom()
  const here = await room.copy(),
    { base } = room.stock
  const read = () => here.call(here.agent, 'read_record', { base, table: 't_teas', record: 'r_sencha' })
  const callTool = (token: string) => (call: ToolCall) => here.tool(token, call.name, call.arguments)
  await show({ args: { base }, callTool: callTool(here.agent) }, async (frame) => {
    await cell(frame, 'Name Sencha').click()
    await frame.getByLabel('New value for Name').fill('Gyokuro')
    await save(frame)
    await cell(frame, 'Name Gyokuro').waitFor()
    expect((await read()).record.values.Name).toBe('Gyokuro')
  })
  // An agent that may only read shows it too, and cannot change it.
  await show({ args: { base }, callTool: callTool(here.reader) }, async (frame) => {
    await cell(frame, 'Name Gyokuro').click()
    await frame.locator('#work p', { hasText: 'Gyokuro' }).waitFor()
    expect(await frame.getByLabel('New value for Name').count()).toBe(0)
  })
  await here.close()
  room.end()
})
