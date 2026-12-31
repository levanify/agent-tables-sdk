import type { SyncSource, Syncs } from '../../host.ts'
import type { Update } from '../../program.ts'
import { say } from '../../words/say.ts'

type Tables = Awaited<ReturnType<Syncs['tables']>>
type From = 'view' | 'csv'
/** A table from elsewhere while somebody sets it up. It keeps both ways, so that trying the other loses nothing. */
export interface Model {
  readonly from: From
  readonly name: string
  readonly keeps: boolean
  /** The base to read from. Empty until one is chosen. */
  readonly base: string
  /** Its tables. Undefined while they are on their way. */
  readonly tables: Tables | undefined
  readonly tablesProblem: string | undefined
  readonly table: string
  readonly view: string
  readonly url: string
  readonly match: string
  readonly minutes: number
  readonly isAdding: boolean
  readonly problem: string | undefined
}
export type Message =
  /** Parts that nothing else depends on. */
  | ({ readonly is: 'fill in' } & Partial<
      Pick<Model, 'from' | 'name' | 'keeps' | 'view' | 'url' | 'match' | 'minutes'>
    >)
  | { readonly is: 'pick base'; readonly base: string }
  | { readonly is: 'tables came'; readonly tables: Tables }
  | { readonly is: 'no tables came'; readonly problem: string }
  | { readonly is: 'pick table'; readonly table: string }
  | { readonly is: 'add' }
  | { readonly is: 'not added'; readonly problem: string }
export type Command =
  | { readonly do: 'read tables'; readonly base: string; readonly alone: true }
  | { readonly do: 'add'; readonly name: string; readonly source: SyncSource }

export const start: Model = {
  from: 'view',
  name: '',
  keeps: false,
  base: '',
  tables: [],
  tablesProblem: undefined,
  table: '',
  view: '',
  url: '',
  match: '',
  minutes: 60,
  isAdding: false,
  problem: undefined,
}
/** The table and the view that are chosen. Without a choice, a table is read through its first view. */
export function chosenIn({ tables, table: id, view: viewId }: Model) {
  const table = tables?.find((one) => one.id === id)
  return { table, view: table?.views.find((one) => one.id === viewId) ?? table?.views[0] }
}
/** What the choices ask for, or what is still missing. */
function asked(model: Model): Omit<Extract<Command, { readonly do: 'add' }>, 'do'> | { readonly problem: string } {
  const { from, keeps, base, minutes } = model,
    { table, view } = chosenIn(model),
    url = model.url.trim(),
    match = model.match.trim(),
    name = model.name.trim() || (table?.name ?? 'New table')
  if (from === 'csv')
    return url === ''
      ? { problem: say('Write the address of the CSV') }
      : { name, source: { keeps, csv: { url, minutes, ...(match === '' ? {} : { match }) } } }
  return table === undefined || view === undefined
    ? { problem: say('Choose a base and a table') }
    : { name, source: { keeps, view: { base, table: table.id, view: view.id } } }
}
export const update: Update<Model, Message, Command> = (model, message) => {
  switch (message.is) {
    case 'fill in': {
      const { is: _is, ...parts } = message
      return [{ ...model, ...parts }, []]
    }
    case 'pick base': {
      const { base } = message,
        next = { ...model, base, table: '', view: '', tablesProblem: undefined }
      // Also without a base, so that the answer about an earlier one is not waited for any more.
      return [{ ...next, tables: base === '' ? [] : undefined }, [{ do: 'read tables', base, alone: true }]]
    }
    case 'tables came':
      return [{ ...model, tables: message.tables }, []]
    case 'no tables came':
      return [{ ...model, tablesProblem: message.problem }, []]
    case 'pick table':
      return [{ ...model, table: message.table, view: '' }, []]
    case 'add': {
      if (model.isAdding) return [model, []]
      const wanted = asked(model)
      return 'problem' in wanted
        ? [{ ...model, problem: wanted.problem }, []]
        : [{ ...model, isAdding: true, problem: undefined }, [{ do: 'add', ...wanted }]]
    }
    case 'not added':
      return [{ ...model, isAdding: false, problem: message.problem }, []]
  }
}
