let base,
  table,
  view,
  after = 0,
  search = '',
  lastChange,
  revision
/** More than one line of text can say. */
const rich = new Set(['link', 'choices', 'files', 'person'])
const ref = () => ({ base: args.base })
const read = () => data('read_base', ref())
async function update(change, says) {
  const result = await edit('edit_base', { ...ref(), revision, edits: [change], says }, read)
  dirty = false
  lastChange = result.change
  await refresh()
}
async function refresh() {
  await display(await read())
}
async function display(snapshot) {
  base = snapshot
  heading.textContent = base.title
  table = base.tables.find((t) => t.id === table?.id) ?? base.tables[0]
  if (!table) {
    draw(node('p', 'No tables yet. Ask the chat to add a table.'))
    say('Empty base')
    return
  }
  view = table.views.find((v) => v.id === view?.id) ?? table.views[0]
  const page = await data('read_records', {
    ...ref(),
    table: table.id,
    view: view?.id,
    after,
    limit: 40,
    search: search || undefined,
  })
  if (base.revision !== page.revision) {
    clear()
    throw Error('The table changed during loading. One moment.')
  }
  revision = page.revision
  const next = async (fn) => {
    fn()
    dirty = false
    await refresh()
  }
  const controls = row(
    select('Table', base.tables, table.id, (id) =>
      next(() => {
        table = { id }
        view = null
        after = 0
      }),
    ),
  )
  if (view)
    controls.append(
      select('View', table.views, view.id, (id) =>
        next(() => {
          view = { id }
          after = 0
        }),
      ),
    )
  const q = input('Filter rows', search)
  const filter = () =>
    next(() => {
      search = q.value
      after = 0
    })
  q.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) run(filter)
  }
  controls.append(q, button('Filter', filter))
  if (base.mayEdit && lastChange)
    controls.append(
      button('Undo', async () => {
        await edit('undo_change', { ...ref(), change: lastChange }, read)
        lastChange = null
        await refresh()
      }),
    )
  const grid = node('table'),
    head = node('tr'),
    editor = node('div')
  const fields = table.fields.filter((f) => !view?.hidden?.includes(f.name))
  for (const field of fields) head.append(node('th', field.name))
  grid.append(head)
  for (const record of page.records) {
    const tr = node('tr')
    for (const field of fields) {
      const value = record.values[field.name] ?? ''
      const td = node('td')
      const label = typeof value === 'object' ? JSON.stringify(value) : String(value)
      const cell = button(label || '—', () => {
        context({
          product: 'tables',
          ...ref(),
          table: table.id,
          record: record.id,
          field: field.id,
          revision,
        })
        if (!base.mayEdit || typeof value === 'object' || field.workedOut || rich.has(field.kind) || field.synced) {
          editor.replaceChildren(node('p', label))
          return
        }
        const i = draft(`New value for ${field.name}`, label)
        const save = async () => {
          const parsed =
            typeof value === 'number' ? Number(i.value) : typeof value === 'boolean' ? i.value === 'true' : i.value
          if (typeof parsed === 'number' && !Number.isFinite(parsed)) throw Error('Enter a number.')
          if (typeof value === 'boolean' && !['true', 'false'].includes(i.value)) throw Error('Enter true or false.')
          await update(
            {
              edit: 'setValues',
              table: table.id,
              records: [
                {
                  id: record.id,
                  values: { [field.id]: i.value === '' ? null : parsed },
                },
              ],
            },
            `Updated ${field.name}`,
          )
        }
        dirty = true
        editor.replaceChildren(
          row(
            i,
            button('Save', save, 'main'),
            button('Cancel', () => {
              dirty = false
              editor.replaceChildren()
            }),
          ),
        )
        i.onkeydown = (e) => {
          if (e.key === 'Enter' && !e.isComposing) run(save)
        }
        i.focus()
        i.select()
      })
      cell.setAttribute('aria-label', `${field.name} ${label}`)
      td.append(cell)
      tr.append(td)
    }
    grid.append(tr)
  }
  const scroll = node('div', null, 'scroll')
  scroll.append(grid)
  const pages = row()
  if (after) pages.append(button('Previous', () => next(() => (after = Math.max(0, after - 40)))))
  if (page.next != null) pages.append(button('Next', () => next(() => (after = page.next))))
  draw(controls, editor, scroll, pages)
  say(`${page.count} records · Revision ${revision} · ${base.yourRole}`)
}
boot(async (text) => {
  await display(JSON.parse(text))
  watch(read, async (now) => {
    if (
      blank ||
      stale ||
      now.revision !== revision ||
      now.mayEdit !== base.mayEdit ||
      now.yourRole !== base.yourRole ||
      now.notAll ||
      base.notAll
    )
      await display(now)
  })
}, refresh)
