import {
  type Base,
  canPair,
  type Field,
  fieldsOf,
  inOrder,
  mostPairs,
  type RollupHow,
  rollupHows,
  type Table,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { howNames } from '../fields.ts'

/** What somebody has chosen so far. An empty text is nothing yet, and an empty `how` shows each value. */
export interface MatchDraft {
  readonly table: string
  readonly pairs: readonly { readonly here: string; readonly there: string }[]
  readonly how: RollupHow | ''
}
export function matchOf(base: Base, table: Table, field: Field | undefined): MatchDraft {
  if (field?.kind !== 'match') {
    const other = inOrder(base.tables).find(({ id }) => id !== table.id) ?? table
    return { table: other.id, pairs: [{ here: '', there: '' }], how: '' }
  }
  const there = base.tables[field.table]
  return {
    table: field.table,
    // A field that was deleted can be chosen again.
    pairs: field.pairs.map((pair) => ({
      here: table.fields[pair.here] === undefined ? '' : pair.here,
      there: there?.fields[pair.there] === undefined ? '' : pair.there,
    })),
    how: field.how ?? '',
  }
}

function FieldChoice({
  says,
  fields,
  value,
  pick,
}: {
  readonly says: string
  readonly fields: readonly Field[]
  readonly value: string
  readonly pick: (field: string) => void
}): ReactNode {
  return (
    <select
      className="ao-input"
      aria-label={says}
      required
      value={fields.some(({ id }) => id === value) ? value : ''}
      onChange={(event) => pick(event.currentTarget.value)}
    >
      <option value="">Choose a field</option>
      {fields.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  )
}
/** Which records of which table a field finds, and what it shows of them. */
export function MatchParts({
  base,
  table,
  field,
  match,
  from,
  change,
  take,
}: {
  readonly base: Base
  readonly table: Table
  readonly field: Field | undefined
  readonly match: MatchDraft
  readonly from: string
  readonly change: (match: MatchDraft) => void
  readonly take: (field: string) => void
}): ReactNode {
  const other = base.tables[match.table],
    ours = fieldsOf(table).filter((one) => canPair(one) && one.id !== field?.id),
    theirs = other === undefined ? [] : fieldsOf(other)
  const setPair = (at: number, parts: Partial<MatchDraft['pairs'][number]>) =>
    change({ ...match, pairs: match.pairs.map((pair, index) => (index === at ? { ...pair, ...parts } : pair)) })
  return (
    <>
      <label className="ao-field">
        Look in
        <select
          className="ao-input"
          required
          value={other === undefined ? '' : match.table}
          onChange={(event) =>
            change({
              ...match,
              table: event.currentTarget.value,
              pairs: match.pairs.map(({ here }) => ({ here, there: '' })),
            })
          }
        >
          {other === undefined ? <option value="">Choose a table</option> : null}
          {inOrder(base.tables).map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="at-options">
        <legend>Records count where</legend>
        {match.pairs.map((pair, at) => (
          <div key={at} className="at-match-pair">
            <FieldChoice
              says={`Field ${at + 1} of ${table.name}`}
              fields={ours}
              value={pair.here}
              pick={(here) => setPair(at, { here })}
            />
            <span>is the same as</span>
            <FieldChoice
              says={`Field ${at + 1} of ${other?.name ?? 'the other table'}`}
              fields={theirs.filter(canPair)}
              value={pair.there}
              pick={(there) => setPair(at, { there })}
            />
            {match.pairs.length === 1 ? null : (
              <IconPress
                icon="close"
                says={`Remove pair ${at + 1}`}
                onPress={() => change({ ...match, pairs: match.pairs.filter((_, index) => index !== at) })}
              />
            )}
          </div>
        ))}
        {match.pairs.length >= mostPairs ? null : (
          <Press
            icon="plus"
            says="Add a pair"
            onPress={() => change({ ...match, pairs: [...match.pairs, { here: '', there: '' }] })}
          />
        )}
        <p className="ao-quiet">Capitals do not count, and a blank field finds nothing.</p>
      </fieldset>
      <div className="ao-pair">
        <label className="ao-field">
          Show
          <select
            className="ao-input"
            value={match.how}
            onChange={(event) => change({ ...match, how: event.currentTarget.value as MatchDraft['how'] })}
          >
            <option value="">Each value</option>
            {rollupHows.map((one) => (
              <option key={one} value={one}>
                {howNames[one]}
              </option>
            ))}
          </select>
        </label>
        {match.how === 'count' ? null : (
          <div className="ao-field">
            of
            <FieldChoice says="The field to show" fields={theirs} value={from} pick={take} />
          </div>
        )}
      </div>
    </>
  )
}
