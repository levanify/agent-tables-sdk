import { People } from '@agent-access/client/effect'
import { flatView, type Incoming, incomingCsv, type Json } from '@agent-tables/engine'
import { Context, Effect, Layer } from 'effect'
import { isNo, orNo } from '../data/as-values.ts'
import { type Fails, type Outage, orRefuse, refuse } from '../data/refusals.ts'
import { type Actor, personOf } from '../rules/people.ts'
import type { fromView, Origin } from '../rules/sync-input.ts'
import { Automation } from './automation.ts'
import { Bases } from './bases.ts'
import { Changes } from './changes.ts'
import { Files } from './files.ts'
import { mayPassOn, viewToPassOn } from './passing-on.ts'

export type FromView = Extract<Origin, { readonly kind: 'view' }>
/** What a source holds now, and what to call it. */
export interface Read {
  readonly incoming: Incoming
  readonly name: string
}

/** What tables are filled from: a view of another base here, or a CSV address. */
export class Sources extends Context.Service<
  Sources,
  {
    /** Whoever a source is read for, if they are still there. */
    readonly actor: (person: string) => Effect.Effect<Actor | undefined, Outage>
    /**
     * What the source holds, in the name of whoever set this up, for this base and this table of it. A new one has no
     * table yet. Files that a view shows come along.
     */
    readonly read: (
      actor: Effect.Effect<Actor | undefined, Outage>,
      target: string,
      table: string | undefined,
      from: Origin,
    ) => Effect.Effect<Read, Fails>
    /** Turns names into IDs, and checks that this person may read there. */
    readonly viewAsked: (actor: Actor, base: string, asked: typeof fromView.Type) => Effect.Effect<FromView, Fails>
  }
>()('tables/Sources') {
  static readonly layer = Layer.effect(
    Sources,
    Effect.gen(function* () {
      const automation = yield* Automation,
        bases = yield* Bases,
        changes = yield* Changes,
        files = yield* Files,
        people = yield* People

      const readView = Effect.fnUntraced(function* (actor: Actor | undefined, target: string, from: FromView) {
        const may = actor === undefined ? undefined : yield* orNo(mayPassOn(bases, actor, from.base, 'viewer'))
        if (may === undefined || isNo(may))
          return yield* refuse(
            'not_allowed',
            `${actor?.person.name ?? 'Whoever set this up'} ${may !== undefined && may.code === 'not_allowed' ? 'no longer sees all of' : 'can no longer open'} the base this is filled from`,
          )
        const { base } = may,
          table = base.tables[from.table],
          view = table?.views[from.view]
        if (table === undefined || view === undefined)
          return yield* refuse(
            'not_there',
            'The view this is filled from is deleted. It goes on when that is brought back',
          )
        // Only what shows. What a view needs to draw itself is not wanted here.
        const { id, name, order, filter, sorts, hidden, fieldOrder } = view,
          plain = {
            id,
            name,
            order,
            sorts,
            hidden,
            kind: 'grid',
            widths: {},
            ...(filter === undefined ? {} : { filter }),
            ...(fieldOrder === undefined ? {} : { fieldOrder }),
          } as const,
          flat = flatView(base, table, plain)
        const tree = flat as unknown as Json
        const fits = yield* changes.alone(target, () =>
          Effect.gen(function* () {
            if (!(yield* files.hasRoom(target, tree))) return false
            yield* files.share(from.base, target, tree)
            return true
          }),
        )
        if (!fits) return yield* refuse('too_large', 'The files of this view do not fit into this base any more')
        const incoming = flat.tables[table.id]
        if (incoming === undefined) return yield* Effect.die(new Error('A flat view has its table'))
        return {
          incoming,
          name: `${yield* bases.title(from.base)}: ${table.name}, ${view.name}`.slice(0, 1_000),
        }
      })
      const readCsv = Effect.fnUntraced(function* (
        target: string,
        table: string | undefined,
        from: Extract<Origin, { readonly kind: 'csv' }>,
      ) {
        const text = yield* automation.readFrom(target, from.url),
          { host } = new URL(from.url)
        if (/^\s*<(?:!doctype|html)/i.test(text)) return yield* refuse('invalid', `${host} sent a web page and not CSV`)
        const { base } = yield* bases.whole(target),
          known = table === undefined ? undefined : base.tables[table]
        return { incoming: yield* orRefuse(incomingCsv(text, from.match, known, base.zone)), name: host }
      })
      return Sources.of({
        actor: (person) =>
          Effect.map(people.identity(person), (identity) => (identity === null ? undefined : personOf(identity))),
        read: Effect.fn('Sources.read')(function* (actor, target, table, from) {
          return from.kind === 'view'
            ? yield* readView(yield* actor, target, from)
            : yield* readCsv(target, table, from)
        }),
        viewAsked: Effect.fn('Sources.viewAsked')(function* (actor, base, asked) {
          if (asked.base === base)
            return yield* refuse('invalid', 'Choose another base. In this one, a link or another view does the same')
          const { table, view } = yield* viewToPassOn(bases, actor, asked, 'viewer')
          return { kind: 'view', base: asked.base, table: table.id, view: view.id }
        }),
      })
    }),
  )
}
