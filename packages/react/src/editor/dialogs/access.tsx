import { type Field, fieldsOf, isWorkedOut, nameField, type Role, type Table } from '@agent-tables/engine'
import { type ReactNode, use, useState } from 'react'
import { MayNow } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { Icon } from '../../controls/icon.tsx'
import { kindIcons } from '../views/kind-icons.ts'

/** Who a rule lets in, by the lowest role that it is for. */
const who: Readonly<Record<Role, string>> = {
  viewer: 'Everyone who has this base',
  commenter: 'Who can comment, edit or owns it',
  editor: 'Who can edit or owns it',
  owner: 'Only owners',
}
/** Who sees only their own records: everyone below this role. */
const whose: Readonly<Record<Role, string>> = {
  viewer: 'Everyone sees all records',
  commenter: 'Who can only look sees only their own',
  editor: 'Who can only look or comment sees only their own',
  owner: 'Everyone but owners sees only their own',
}
const RoleChoice = ({
  label,
  isHidden = false,
  value,
  says = who,
  from = 'viewer',
  pick,
}: {
  readonly label: string
  /** The label is only for who cannot see where the box stands. */
  readonly isHidden?: boolean
  readonly value: Role
  readonly says?: Readonly<Record<Role, string>>
  /** The lowest role to choose. */
  readonly from?: 'viewer' | 'editor'
  readonly pick: (role: Role) => void
}): ReactNode => {
  const box = (
    <select
      className="ao-input"
      aria-label={isHidden ? label : undefined}
      value={value}
      onChange={(event) => pick(event.currentTarget.value as Role)}
    >
      {(Object.keys(says) as Role[])
        .filter((role) => from === 'viewer' || role === 'editor' || role === 'owner')
        .map((role) => (
          <option key={role} value={role}>
            {says[role]}
          </option>
        ))}
    </select>
  )
  return isHidden ? (
    box
  ) : (
    <label className="ao-field">
      {label}
      {box}
    </label>
  )
}

type Rule = { readonly see: Role; readonly change: Role }
const ruleOf = (table: Table, { id }: Field): Rule => {
  const { see = 'viewer', change = 'editor' } = table.access?.fields?.[id] ?? {}
  return { see, change }
}
/** Who sees a table, its records and its fields, and who changes its fields. */
export function Access({
  act,
  table,
  close,
}: {
  readonly act: Act
  readonly table: Table
  readonly close: () => void
}): ReactNode {
  const [see, setSee] = useState<Role>(table.access?.see ?? 'viewer'),
    [below, setBelow] = useState<Role>(table.access?.records?.below ?? 'viewer'),
    [by, setBy] = useState<readonly string[]>(table.access?.records?.by ?? ['maker']),
    /** Only what was changed here, so that rules somebody else sets in the meantime stay. */
    [changed, setChanged] = useState<Readonly<Record<string, Rule>>>({})
  const own = nameField(table),
    fields = fieldsOf(table),
    people = [
      { id: 'maker', says: 'They made it' },
      ...fields.flatMap(({ id, name, kind }) => (kind === 'person' ? [{ id, says: `They are in ${name}` }] : [])),
    ],
    chosen = by.filter((one) => people.some(({ id }) => id === one)),
    isNobodys = below !== 'viewer' && chosen.length === 0
  return (
    <Dialog
      title={`Who can see ${table.name}`}
      wide
      close={close}
      problem={isNobodys ? 'Say which records are theirs' : undefined}
      done={() => {
        if (isNobodys) return
        const edit = {
          edit: 'setAccess',
          table: table.id,
          see,
          records: below === 'viewer' ? null : { below, by: chosen },
          fields: changed,
        }
        if (act([edit], `Say who can see ${table.name}`)) close()
      }}
    >
      <RoleChoice label="Who sees this table" value={see} pick={setSee} />
      <RoleChoice label="Which records they see" value={below} says={whose} pick={setBelow} />
      {below === 'viewer' ? null : (
        <fieldset className="at-options at-ticks">
          <legend>A record is somebody's own if</legend>
          {people.map(({ id, says }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={chosen.includes(id)}
                onChange={(event) =>
                  setBy(event.currentTarget.checked ? [...chosen, id] : chosen.filter((one) => one !== id))
                }
              />
              {says}
            </label>
          ))}
        </fieldset>
      )}
      <div className="at-import at-access">
        <table>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Who sees it</th>
              <th scope="col">Who changes it</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((field) => {
              const rule = changed[field.id] ?? ruleOf(table, field),
                set = (part: Partial<Rule>) => setChanged({ ...changed, [field.id]: { ...rule, ...part } })
              return (
                <tr key={field.id}>
                  <th scope="row">
                    <span className="at-field-name">
                      <Icon name={kindIcons[field.kind]} />
                      <span className="at-cut">{field.name}</span>
                    </span>
                  </th>
                  <td>
                    {field === own ? (
                      <span className="ao-quiet">Everyone who sees the table</span>
                    ) : (
                      <RoleChoice
                        isHidden
                        label={`Who sees ${field.name}`}
                        value={rule.see}
                        pick={(role) => set({ see: role })}
                      />
                    )}
                  </td>
                  <td>
                    {isWorkedOut(field) ? (
                      <span className="ao-quiet">It is worked out</span>
                    ) : (
                      <RoleChoice
                        isHidden
                        label={`Who changes ${field.name}`}
                        value={rule.change}
                        from="editor"
                        pick={(role) => set({ change: role })}
                      />
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="ao-quiet">
        Owners always see and change everything. What is worked out from something hidden is hidden as well, and so are
        views, forms, charts and workflows that rest on it. An editor who may not see or change everything can still
        change records and make personal views, but not how the base is built.
      </p>
    </Dialog>
  )
}

/** Shows owners which fields are not for everyone. */
export function FieldLock({ table, field }: { readonly table: Table; readonly field: Field }): ReactNode {
  const { role } = use(MayNow),
    { see, change } = ruleOf(table, field)
  if (role !== 'owner' || (see === 'viewer' && change === 'editor')) return null
  const says = [
    ...(see === 'viewer' ? [] : [`Who sees it: ${who[see].toLowerCase()}`]),
    ...(change === 'editor' ? [] : [`Who changes it: ${who[change].toLowerCase()}`]),
  ].join('. ')
  return (
    <span className="at-field-lock" role="img" aria-label={says} title={says}>
      <Icon name="lock" />
    </span>
  )
}
