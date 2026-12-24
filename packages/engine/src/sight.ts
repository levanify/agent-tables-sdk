import { binds, isLimited } from './access.ts'
import { aiOf, madeFrom } from './ai.ts'
import type { Change } from './change.ts'
import {
  type Base,
  type Baseline,
  type Comment,
  type Dashboard,
  type Field,
  isChart,
  type Row,
  type Source,
  type Table,
  type Value,
  type View,
  type Widget,
} from './model.ts'
import type { Role } from './refusal.ts'
import { type Json, type Put, same, valueAt } from './tree.ts'

type Items<Item> = Readonly<Record<string, Item>>
type Ids = ReadonlySet<string>
/** The items that are left, as they are left. The same object if that is all of them. */
function kept<Item>(items: Items<Item>, turn: (item: Item, id: string) => Item | undefined): Items<Item> {
  const next: Record<string, Item> = {}
  let isSame = true
  for (const [id, item] of Object.entries(items)) {
    const left = turn(item, id)
    if (left !== item) isSame = false
    if (left !== undefined) next[id] = left
  }
  return isSame ? items : next
}
/** The object itself if every part is still what it was. Parts that are undefined are left out. */
function withParts<Whole extends object>(
  whole: Whole,
  parts: { readonly [Part in keyof Required<Whole>]: Whole[Part] | undefined },
): Whole {
  const entries = Object.entries(parts).filter(([, part]) => part !== undefined)
  return entries.length === Object.keys(whole).length &&
    entries.every(([name, part]) => whole[name as keyof Whole] === part)
    ? whole
    : (Object.fromEntries(entries) as Whole)
}

const mentioned = new WeakMap<object, readonly string[]>()
/** The IDs of tables, fields and records that are named anywhere in something, in formulas and texts too. */
function mentions(item: object, without: readonly string[] = []): readonly string[] {
  let ids = mentioned.get(item)
  if (ids === undefined) {
    const text = JSON.stringify(item, (key, value: unknown) => (without.includes(key) ? undefined : value))
    ids = [...new Set(text.match(/\b[tfr]_[A-Za-z0-9]{1,60}\b/g) ?? [])]
    mentioned.set(item, ids)
  }
  return ids
}

/** What the rules hide from somebody, with everything that rests on it. */
interface Hidden {
  readonly tables: Ids
  /** For each table. */
  readonly fields: ReadonlyMap<string, Ids>
  /** The same text for the same things. */
  readonly key: string
}
const none: Ids = new Set()
/** The records of each table where not everybody sees all of them, that this person does see. */
type Reach = ReadonlyMap<string, Ids>
class Rules {
  readonly #whole: Base
  readonly #reach: Reach
  readonly tables = new Set<string>()
  readonly fields = new Map<string, Set<string>>()
  constructor(whole: Base, role: Role, reach: Reach) {
    this.#whole = whole
    this.#reach = reach
    const all = Object.values(whole.tables)
    for (const { id, access, fields } of all) {
      if (binds(access?.see, role)) this.tables.add(id)
      const rules = Object.entries(access?.fields ?? {})
      this.fields.set(
        id,
        new Set(rules.flatMap(([field, { see }]) => (binds(see, role) && fields[field] !== undefined ? [field] : []))),
      )
    }
    for (let isDone = false; !isDone; ) {
      isDone = true
      for (const { id, fields } of all) {
        const out = this.fields.get(id)
        if (out === undefined || this.tables.has(id)) continue
        for (const field of Object.values(fields)) {
          // The filter of a link only guides the picker, so the link does not rest on it.
          if (
            out.has(field.id) ||
            !(this.restsOnHidden(field, id, field.kind === 'link' ? ['filter'] : []) || this.#saysHidden(id, field))
          )
            continue
          out.add(field.id)
          isDone = false
        }
        if (Object.keys(fields).length > out.size) continue
        this.tables.add(id)
        isDone = false
      }
    }
  }
  /**
   * Whether AI wrote a field from something hidden. Other fields are worked out anew from what somebody sees, but
   * this text is kept, and holds whatever AI read. So it also counts what lies behind the links that it reads.
   */
  #saysHidden(table: string, field: Field): boolean {
    if (aiOf(field) === undefined) return false
    const looked = new Set<string>()
    const look = (of: string, one: Field): boolean => {
      // Each by itself is hidden already where it names something hidden.
      if (one.kind === 'changedAt' || one.kind === 'changedBy') return false
      const from = this.#whole.tables[of]
      return (
        from !== undefined &&
        madeFrom(this.#whole, from, one).some(([target, id]) => {
          const key = `${target.id}/${id}`,
            next = target.fields[id]
          if (this.tables.has(target.id) || this.fields.get(target.id)?.has(id) === true) return true
          if (one.kind !== 'formula' && one.kind !== 'button' && aiOf(one) === undefined && this.#reach.has(target.id))
            return true
          if (next === undefined || looked.has(key)) return false
          looked.add(key)
          return look(target.id, next)
        })
      )
    }
    return look(table, field)
  }
  isHidden(record: string): boolean {
    return [...this.#reach].some(
      ([table, seen]) => this.#whole.tables[table]?.records[record] !== undefined && !seen.has(record),
    )
  }
  /** Whether something names a hidden table, field or record. A field counts in the tables that it can be about. */
  restsOnHidden(item: object, table?: string, without?: readonly string[]): boolean {
    const ids = mentions(item, without),
      about = new Set(table === undefined ? [] : [table])
    for (const id of ids) {
      if (id.startsWith('t_')) {
        if (this.tables.has(id)) return true
        about.add(id)
      } else if (id.startsWith('r_') && this.isHidden(id)) return true
    }
    // What a set gets while it is gone through comes along too.
    for (const one of about)
      for (const id of ids) {
        if (this.fields.get(one)?.has(id) === true) return true
        const field = this.#whole.tables[one]?.fields[id]
        if (field?.kind === 'link') about.add(field.table)
      }
    return false
  }
}

const changes = new WeakMap<object, { readonly from: object; readonly ids: readonly string[] }>()
/** The records that are not the same object in both. Everybody who looks at a change asks for the same two. */
function changedIn(from: Table['records'], to: Table['records']): readonly string[] {
  const known = changes.get(to)
  if (known?.from === from) return known.ids
  const ids: string[] = []
  for (const id in to) if (from[id] !== to[id]) ids.push(id)
  for (const id in from) if (to[id] === undefined) ids.push(id)
  changes.set(to, { from, ids })
  return ids
}
/** What changes a record on its way to somebody. */
interface Lens {
  readonly seen: Ids | undefined
  /** The fields that are left, if some are not. */
  readonly fields: Ids | undefined
  /** Links to tables where only some records are seen. */
  readonly links: readonly (readonly [field: string, seen: Ids])[]
  readonly names: MakerNames
}
/** What somebody reads as the maker of something. Two with the same print say the same. */
export interface MakerNames {
  readonly print: string
  readonly of: (name: string) => string
}
/**
 * Records and comments keep a workflow or form as their maker by its name. Of hidden ones nobody learns the name, also
 * not one they had before or until they were deleted. So only names that are known to be seen are passed on.
 */
export function makerNames(whole: Base, seen: Pick<Base, 'forms' | 'workflows'>): MakerNames {
  const people = Object.values(whole.people ?? {}),
    known = new Set(['', 'Sync', 'AI', ...people.flatMap(({ id, name }) => [id, name])]),
    names = new Map<string, string>()
  // AI writes for whoever set it off.
  for (const [all, left, says] of [
    [whole.forms, seen.forms, 'A form'],
    [whole.workflows, seen.workflows, 'A workflow'],
  ] as const)
    for (const { id, name } of Object.values(all))
      if (left[id] === undefined) names.set(name, says).set(`AI for ${name}`, 'AI')
      else known.add(name)
  const agents = people.map(({ name }) => ` for ${name}`),
    print = JSON.stringify([[...names], [...known]])
  const worked = (name: string): string => {
    if (known.has(name) || agents.some((end) => name.endsWith(end))) return name
    if (name.startsWith('AI for ')) return known.has(name.slice(7)) ? name : 'AI'
    return 'Somebody'
  }
  return {
    print,
    of: (name) => {
      let says = names.get(name)
      if (says === undefined) {
        says = worked(name)
        names.set(name, says)
      }
      return says
    },
  }
}
const isSameLens = (a: Lens, b: Lens): boolean =>
  (a.fields === undefined) === (b.fields === undefined) &&
  (a.fields === undefined || a.fields.symmetricDifference(b.fields ?? none).size === 0) &&
  a.links.length === b.links.length &&
  a.links.every(([field, seen], at) => b.links[at]?.[0] === field && b.links[at]?.[1] === seen) &&
  a.names.print === b.names.print
function through(row: Row, { fields, links, names }: Lens): Row {
  const values = kept<Value>(row.values, (value, id) => {
    // Also values of fields that are deleted: nobody knows any more who could see them.
    if (fields?.has(id) === false) return undefined
    const seen = Array.isArray(value) ? links.find(([field]) => field === id)?.[1] : undefined
    if (seen === undefined) return value
    const ids = (value as readonly string[]).filter((one) => seen.has(one))
    return ids.length === 0 ? undefined : ids.length === (value as readonly string[]).length ? value : ids
  })
  const named = <Note extends { readonly by: string }>(note: Note): Note => {
    const by = names.of(note.by)
    return by === note.by ? note : { ...note, by }
  }
  const { by } = named(row),
    changed = row.changed === undefined ? undefined : named(row.changed),
    stamps =
      row.stamps === undefined
        ? undefined
        : kept(row.stamps, (stamp, id) => (fields?.has(id) === false ? undefined : named(stamp))),
    // The print of a value would tell whether a guess at it is right.
    ai = row.ai === undefined ? undefined : kept(row.ai, (print, id) => (fields?.has(id) === false ? undefined : print))
  if (values === row.values && by === row.by && changed === row.changed && stamps === row.stamps && ai === row.ai)
    return row
  return {
    ...row,
    by,
    values,
    ...(changed === undefined ? {} : { changed }),
    ...(stamps === undefined ? {} : { stamps }),
    ...(ai === undefined ? {} : { ai }),
  }
}

interface State {
  readonly whole: Base
  readonly seen: Base
  readonly hidden: Hidden
  readonly reach: Reach
  readonly lenses: ReadonlyMap<string, Lens>
  readonly names: MakerNames
}
/**
 * What one person sees of a base, with the same objects for what is not changed on its way. It remembers what it
 * did last, so after an edit only the records that were changed are looked at again.
 */
export class Sight {
  readonly person: string
  readonly role: Role
  readonly #known = new WeakMap<Base, Base>()
  /** Views of others are nobody else's business, also where nothing is hidden. */
  readonly #tables = new WeakMap<Table, Table>()
  #last: State | undefined
  constructor(person: string, role: Role) {
    this.person = person
    this.role = role
  }
  of(whole: Base): Base {
    let seen = this.#known.get(whole)
    if (seen === undefined) {
      seen = isLimited(whole, this.role) ? this.#part(whole) : this.#all(whole)
      this.#known.set(whole, seen)
    }
    return seen
  }
  #all(whole: Base): Base {
    const tables = kept(whole.tables, (table) => {
      let seen = this.#tables.get(table)
      if (seen === undefined) {
        const views = kept(table.views, (view) => (this.#isOfOthers(view) ? undefined : view))
        seen = views === table.views ? table : { ...table, views }
        this.#tables.set(table, seen)
      }
      return seen
    })
    return tables === whole.tables ? whole : { ...whole, tables }
  }
  #isOfOthers = ({ owner }: View): boolean => owner !== undefined && owner !== this.person

  #part(whole: Base): Base {
    const last = this.#last,
      reach = this.#reach(whole),
      rules = new Rules(whole, this.role, reach),
      key = JSON.stringify([[...rules.tables], [...rules.fields].map(([table, fields]) => [table, ...fields])])
    const isStable =
      last?.hidden.key === key &&
      last.reach.size === reach.size &&
      [...reach].every(([table, seen]) => last.reach.get(table) === seen) &&
      Object.values(whole.tables).every(({ id, fields }) => last.whole.tables[id]?.fields === fields)
    /** What was worked out before, if nothing that it depends on is different. */
    const again = <Part extends 'forms' | 'workflows' | 'dashboards' | 'comments'>(
      part: Part,
      turn: () => Base[Part],
    ): Base[Part] => (isStable && last.whole[part] === whole[part] ? last.seen[part] : turn())
    const left = <Item extends object>(items: Items<Item>) =>
      kept(items, (item) => (rules.restsOnHidden(item) ? undefined : item))
    const forms = again('forms', () => left(whole.forms)),
      workflows = again('workflows', () => left(whole.workflows)),
      dashboards =
        last?.whole.workflows === whole.workflows
          ? again('dashboards', () => pagesLeft(rules, whole, workflows))
          : pagesLeft(rules, whole, workflows),
      names = makerNames(whole, { forms, workflows }),
      commentsLeft = () => kept(whole.comments, (one) => commentLeft(rules, reach, names, one)),
      comments = last?.names.print === names.print ? again('comments', commentsLeft) : commentsLeft()
    const lenses = new Map<string, Lens>()
    const tables = kept(whole.tables, (table) => {
      if (rules.tables.has(table.id)) return undefined
      const out = rules.fields.get(table.id) ?? none,
        fields = Object.values(table.fields)
      const lens: Lens = {
        seen: reach.get(table.id),
        fields:
          out.size === 0 && Object.keys(table.access?.fields ?? {}).every((id) => table.fields[id] !== undefined)
            ? undefined
            : new Set(fields.flatMap(({ id }) => (out.has(id) ? [] : [id]))),
        links: fields.flatMap((field) => {
          const seen = field.kind === 'link' && field.holds ? reach.get(field.table) : undefined
          return seen === undefined ? [] : [[field.id, seen] as const]
        }),
        names,
      }
      lenses.set(table.id, lens)
      const was = last?.lenses.get(table.id),
        isLike = was !== undefined && isSameLens(was, lens)
      if (isStable && isLike && last.whole.tables[table.id] === table) return last.seen.tables[table.id]
      return this.#table(rules, table, out, lens, isLike)
    })
    const parts: { readonly [Part in keyof Required<Base>]: Base[Part] | undefined } = {
      tables,
      forms,
      dashboards,
      workflows,
      comments,
      zone: whole.zone,
      people: whole.people,
      app: whole.app,
    }
    const seen = withParts(whole, parts)
    this.#last = { whole, seen, hidden: { tables: rules.tables, fields: rules.fields, key }, reach, lenses, names }
    return seen
  }
  /** Which records somebody sees where that depends on who is named in them. */
  #reach(whole: Base): Reach {
    const reach = new Map<string, Ids>()
    for (const table of Object.values(whole.tables)) {
      const rule = table.access?.records
      if (rule === undefined || !binds(rule.below, this.role)) continue
      const named = rule.by.filter((id) => table.fields[id]?.kind === 'person'),
        isMaker = rule.by.includes('maker')
      const isSeen = (row: Row | undefined): boolean =>
        row !== undefined &&
        ((isMaker && (row.by === this.person || row.maker === this.person)) ||
          named.some((id) => {
            const value = row.values[id]
            return Array.isArray(value) && value.includes(this.person)
          }))
      const before = this.#last?.whole.tables[table.id],
        had = this.#last?.reach.get(table.id)
      if (had !== undefined && before !== undefined && isSameRule(before, table)) {
        let seen: Set<string> | undefined
        for (const id of before.records === table.records ? [] : changedIn(before.records, table.records)) {
          const is = isSeen(table.records[id])
          if (is === had.has(id)) continue
          seen ??= new Set(had)
          if (is) seen.add(id)
          else seen.delete(id)
        }
        reach.set(table.id, seen ?? had)
      } else {
        const seen = new Set<string>()
        for (const id in table.records) if (isSeen(table.records[id])) seen.add(id)
        reach.set(table.id, seen)
      }
    }
    return reach
  }
  #table(rules: Rules, table: Table, out: Ids, lens: Lens, isLike: boolean): Table {
    const fields = kept(table.fields, (field): Field | undefined => {
      if (out.has(field.id)) return undefined
      if (field.kind !== 'link' || field.filter === undefined || !rules.restsOnHidden(field.filter, field.table))
        return field
      const { filter: _filter, ...rest } = field
      return rest
    })
    const views = kept(table.views, (view) => (this.#isOfOthers(view) ? undefined : viewLeft(rules, table, out, view)))
    const isThere = Object.values(views).some(({ owner }) => owner === undefined)
    const templates =
      table.templates === undefined
        ? undefined
        : kept(table.templates, (one) => (rules.restsOnHidden(one, table.id) ? undefined : one))
    const baselines =
      table.baselines === undefined
        ? undefined
        : kept(table.baselines, (plan) =>
            rules.restsOnHidden(plan, table.id, ['days']) ? undefined : planLeft(plan, lens),
          )
    const records = this.#records(table, lens, isLike)
    const isWhole =
      fields === table.fields &&
      views === table.views &&
      templates === table.templates &&
      baselines === table.baselines &&
      records === table.records
    // Of the rules, somebody only learns what they cannot change among what they see.
    const locked = Object.entries(table.access?.fields ?? {}).flatMap(([id, { change }]) =>
      change !== undefined && !out.has(id) && binds(change, this.role) ? [[id, { change }] as const] : [],
    )
    return withParts(table, {
      id: table.id,
      name: table.name,
      order: table.order,
      fields,
      records,
      views: isThere ? views : { ...views, ...plainView(table) },
      templates,
      source: table.source === undefined ? undefined : withoutPlace(table.source),
      baselines,
      access: isWhole ? table.access : locked.length === 0 ? undefined : { fields: Object.fromEntries(locked) },
    })
  }
  #records(table: Table, lens: Lens, isLike: boolean): Table['records'] {
    const { seen } = lens
    const seenRow = (id: string): Row | undefined => {
      const row = table.records[id]
      return row === undefined || seen?.has(id) === false ? undefined : through(row, lens)
    }
    const from = this.#last?.whole.tables[table.id]?.records,
      done = this.#last?.seen.tables[table.id]?.records
    if (isLike && from !== undefined && done !== undefined && isSameRule(this.#last?.whole.tables[table.id], table)) {
      if (from === table.records) return done
      // Nothing was left out so far, so what is there now is it, with the few that differ.
      const next: Record<string, Row> = { ...(from === done ? table.records : done) }
      let isSame = from === done
      for (const id of changedIn(from, table.records)) {
        const row = seenRow(id)
        if (row !== table.records[id]) isSame = false
        if (row === undefined) delete next[id]
        else next[id] = row
      }
      return isSame ? table.records : next
    }
    return kept(table.records, (_row, id) => seenRow(id))
  }
}
/** What fills a table can be named after a base or a host that is nobody's business here. */
const withoutPlace = (source: Source): Source => ({ ...source, name: 'elsewhere' })
/** A saved plan without the days of records that are not seen. */
function planLeft(plan: Baseline, { seen }: Lens): Baseline {
  const days = seen === undefined ? plan.days : kept(plan.days, (one, id) => (seen.has(id) ? one : undefined))
  return days === plan.days ? plan : { ...plan, days }
}
/** Whether it is still decided in the same way whose record a record is. */
const isSameRule = (was: Table | undefined, is: Table): boolean =>
  was?.access === is.access && (is.access?.records === undefined || was?.fields === is.fields)
/** Everything that names a field of the table, besides plain lists that only lose it. */
function viewLeft(rules: Rules, table: Table, out: Ids, view: View): View | undefined {
  if (rules.restsOnHidden(view, table.id, ['hidden', 'widths', 'fieldOrder', 'summaries'])) return undefined
  const isLeft = (id: string) => !out.has(id)
  const pick = <Item>(items: Items<Item>) => kept(items, (item, id) => (isLeft(id) ? item : undefined))
  const { hidden, widths, fieldOrder, summaries } = view
  if (out.size === 0 || [...hidden, ...Object.keys({ ...widths, ...summaries }), ...(fieldOrder ?? [])].every(isLeft))
    return view
  return {
    ...view,
    hidden: hidden.filter(isLeft),
    widths: pick(widths),
    ...(fieldOrder === undefined ? {} : { fieldOrder: fieldOrder.filter(isLeft) }),
    ...(summaries === undefined ? {} : { summaries: pick(summaries) }),
  }
}
/** A table has a view for everyone. This one stands in when all of them rest on something hidden. */
const plainView = ({ id }: Table): Items<View> => {
  const view = `v_${id.slice(2)}`
  return { [view]: { id: view, name: 'All records', order: 1, kind: 'grid', sorts: [], hidden: [], widths: {} } }
}
/** The part of a page, without the fields and buttons in it that rest on something hidden. */
function widgetLeft(rules: Rules, widget: Widget): Widget | undefined {
  if (widget.kind === 'text' || widget.kind === 'header') return widget
  const isLeft = (item: object) => !('table' in widget && rules.restsOnHidden(item, widget.table))
  const some = <Item extends object>(items: readonly Item[]): readonly Item[] =>
    items.every(isLeft) ? items : items.filter(isLeft)
  if (widget.kind === 'review') {
    const { fields, buttons, ...rest } = widget
    return rules.restsOnHidden(rest)
      ? undefined
      : withParts(widget, { ...rest, fields: some(fields), buttons: buttons && some(buttons) } as Required<
          typeof widget
        >)
  }
  if (widget.kind !== 'list' || widget.fields === undefined) return rules.restsOnHidden(widget) ? undefined : widget
  const { fields, ...rest } = widget,
    left = fields.filter((field) => isLeft({ field }))
  return rules.restsOnHidden(rest) || (left.length === 0 && fields.length > 0)
    ? undefined
    : left.length === fields.length
      ? widget
      : { ...widget, fields: left }
}
/** Without the widgets that rest on something hidden, or that a hidden filter of the page counts for. */
function pageLeft(rules: Rules, page: Dashboard): Dashboard | undefined {
  const wide = (page.filters ?? []).filter((one) => rules.restsOnHidden(one))
  const widgets = page.widgets.flatMap((widget) =>
    (isChart(widget) || widget.kind === 'review') && wide.some(({ table }) => table === widget.table)
      ? []
      : (widgetLeft(rules, widget) ?? []),
  )
  const left = withWidgets(page, widgets)
  if (left === undefined || wide.length === 0) return left
  const { filters, ...rest } = left,
    others = filters?.filter((one) => !wide.includes(one)) ?? []
  return { ...rest, ...(others.length === 0 ? {} : { filters: others }) }
}
function withWidgets(page: Dashboard, widgets: Dashboard['widgets']): Dashboard | undefined {
  if (widgets.length === page.widgets.length && widgets.every((one, at) => one === page.widgets[at])) return page
  return widgets.length === 0 ? undefined : { ...page, widgets }
}
/** The pages, without buttons for a workflow or page that is not left, and without what followed a review that went. */
function pagesLeft(rules: Rules, { dashboards, workflows }: Base, left: Base['workflows']): Base['dashboards'] {
  let pages = kept(dashboards, (page) => pageLeft(rules, page))
  const isGone = (all: Items<object>, now: Items<object>, id: string) => all[id] !== undefined && now[id] === undefined
  for (let isDone = false; !isDone; ) {
    const now = pages
    const stays = (page: Dashboard, widget: Widget): boolean => {
      if (widget.kind === 'button' && widget.does.kind === 'run' && isGone(workflows, left, widget.does.workflow))
        return false
      if (widget.kind === 'button' && widget.does.kind === 'page' && isGone(dashboards, now, widget.does.page))
        return false
      const review = 'follows' in widget ? widget.follows?.widget : undefined,
        has = (one: Dashboard | undefined) => one?.widgets.some(({ id }) => id === review) === true
      return review === undefined || has(page) || !has(dashboards[page.id])
    }
    pages = kept(now, (page) =>
      withWidgets(
        page,
        page.widgets.filter((widget) => stays(page, widget)),
      ),
    )
    isDone = pages === now
  }
  return pages
}
function commentLeft(rules: Rules, reach: Reach, names: MakerNames, comment: Comment): Comment | undefined {
  if (rules.tables.has(comment.table) || reach.get(comment.table)?.has(comment.record) === false) return undefined
  const byName = names.of(comment.byName)
  return byName === comment.byName ? comment : { ...comment, byName }
}

/** The base with only what this person may see. The same object if that is all of it. */
export const seenBy = (base: Base, person: string, role: Role): Base => new Sight(person, role).of(base)

/** Places that are shown and changed as one. */
function isOne(at: readonly string[]): boolean {
  const [top, , part, , what] = at
  if (top === 'comments') return at.length === (part === 'reactions' ? 4 : 3)
  if (top !== 'tables') return at.length === 2 || top === 'zone'
  if (part === 'records') return at.length === (what === 'values' || what === 'stamps' ? 6 : 5) && what !== undefined
  return at.length === 4 || part === 'access'
}
/** The steps from one state of something to another. What is the same object is not looked at. */
export function between(was: unknown, is: unknown, at: readonly string[] = []): readonly Put[] {
  const puts: Put[] = []
  const branch = (value: unknown): value is Items<unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  const look = (before: unknown, after: unknown, place: readonly string[]): void => {
    if (before === after) return
    if (!branch(before) || !branch(after) || isOne(place)) {
      const [left, right] = [(before ?? null) as Json, (after ?? null) as Json]
      if (!same(left, right)) puts.push({ at: place.join('/'), before: left, after: right })
      return
    }
    for (const key in before) if (before[key] !== after[key]) look(before[key], after[key], [...place, key])
    for (const key in after) if (before[key] === undefined) look(undefined, after[key], [...place, key])
  }
  look(was, is, at)
  return puts
}
/** A state of the base, whole and as somebody sees it. */
export interface Both {
  readonly whole: Base
  readonly seen: Base
}
/** Whether steps say something about the personal view of somebody else. */
export function isAboutOthersViews(puts: readonly Put[], person: string, ...bases: readonly Base[]): boolean {
  const isTheirs = (view: unknown) => {
    const owner = (view as View | null | undefined)?.owner
    return owner !== undefined && owner !== person
  }
  return puts.some(({ at, before, after }) => {
    const [top, table = '', part, view = '', inside] = at.split('/')
    if (top !== 'tables') return false
    if (part === undefined)
      return [before, after].some((one) => Object.values((one as unknown as Table | null)?.views ?? {}).some(isTheirs))
    if (part !== 'views') return false
    if (inside === undefined) return isTheirs(before) || isTheirs(after)
    const all = bases.flatMap((base) => base.tables[table]?.views[view] ?? [])
    // One that is gone by now could have been anybody's.
    return all.length === 0 || all.some(isTheirs)
  })
}
/** A change without the words of whoever made it, which can name what is hidden. */
export function withoutWords(change: Change, seen: Base, isEmpty: boolean): Change {
  const { undoes: _undoes, ...rest } = change,
    [, id = ''] = change.by.split(' '),
    isPart = change.via === 'form' || change.via === 'workflow',
    // AI that nobody set off names the form or workflow that did.
    isKnown = isPart ? (change.via === 'form' ? seen.forms[id] : seen.workflows[id]) !== undefined : change.by !== 'ai'
  const who = isEmpty
    ? { by: '', byName: 'Somebody' }
    : isKnown
      ? {}
      : { by: '', byName: change.via === 'form' ? 'A form' : change.via === 'ai' ? 'AI' : 'A workflow' }
  return { ...rest, ...who, changeId: '', session: '', says: 'Something changed' }
}
/** Whether this person made a change, by hand or through an agent. */
export const isBy = ({ by, via }: Pick<Change, 'by' | 'via'>, person: string): boolean =>
  by === person && (via === 'web' || via === 'agent')
/** A change as it looks to somebody: what is different for them, in words that give nothing else away. */
export function seenChange(change: Change, before: Both, after: Both, { person, role }: Sight): Change {
  const isPart = isLimited(before.whole, role) || isLimited(after.whole, role)
  if (!isPart && !isAboutOthersViews(change.puts, person, before.whole, after.whole)) return change
  const { people: _before, ...was } = before.seen,
    { people: _after, ...is } = after.seen,
    puts = between(was, is)
  return { ...(isBy(change, person) ? change : withoutWords(change, after.seen, puts.length === 0)), puts }
}
/**
 * An old change with only what somebody sees now, for the history of a record that they see. Links to records that
 * they do not see are left out, as if they had never been there.
 */
export function seenInHistory(change: Change, seen: Base, table: string, record: string, person: string): Change {
  const isSeen = (id: string) => Object.values(seen.tables).some(({ records }) => records[id] !== undefined)
  const clean = (value: Json): Json =>
    Array.isArray(value)
      ? value.filter((one) => typeof one !== 'string' || !one.startsWith('r_') || isSeen(one))
      : typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).map(([key, part]) => [key, clean(part)]))
        : value
  const puts = change.puts.flatMap((put) => {
    const [, of, part, id = ''] = put.at.split('/')
    if (part === undefined) {
      // A table that came or went whole. Only this record of it is asked for.
      const only = (value: Json): Json => {
        const row = valueAt(value, `records/${record}`)
        return row === null ? null : { records: { [record]: clean(row) } }
      }
      return [{ ...put, before: only(put.before), after: only(put.after) }]
    }
    if (!(of === table && id === record) && !isSeen(id)) return []
    return [{ ...put, before: clean(put.before), after: clean(put.after) }]
  })
  return { ...(isBy(change, person) ? change : withoutWords(change, seen, false)), puts }
}
