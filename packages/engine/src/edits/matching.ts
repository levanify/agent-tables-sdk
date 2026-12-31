import { Schema } from 'effect'
import { linked } from '../cells.ts'
import { matcher } from '../matches.ts'
import { type Field, type FieldOf, isWorkedOut, type Row } from '../model.ts'
import { isRefusal, refuse } from '../refusal.ts'
import { list } from '../schema.ts'
import { same } from '../tree.ts'
import { find } from '../values.ts'
import { chain, edit, fieldKey, ownId, tableIn, tableKey, values } from './edit.ts'
import { noteChange } from './keeping.ts'
import { read, recordKey, recordStep } from './records.ts'

export const matchingEdits = [
  edit(
    {
      name: 'upsertRecords',
      says: 'Update the record that has the same values in one to three fields, or add it when there is none. Refused when several match',
      example: {
        table: 'People',
        match: ['Email'],
        records: [{ values: { Email: 'ada@example.com', Stage: 'Lead' } }],
      },
    },
    {
      table: tableKey,
      match: list(fieldKey, 3, 1).annotate({ description: 'The fields that say which record it is' }),
      records: list(
        Schema.Struct({ id: ownId.annotate({ description: 'Your own ID, if it is added' }), values }),
        5_000,
        1,
      ),
      newOptions: Schema.optional(Schema.Boolean).annotate({
        description: 'Make the options of a choice that are not there yet',
      }),
    },
    ({ base }, input, context) => {
      const table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      const fields: Field[] = []
      for (const name of input.match) {
        const field = find('field', table.fields, name)
        if (isRefusal(field)) return field
        fields.push(field)
      }
      const match = matcher(base, table, fields)
      if (isRefusal(match)) return match
      // An option that is still to be made matches nothing that is there.
      const make = input.newOptions === true ? (_field: Field, name: string) => `new ${name.toLowerCase()}` : undefined,
        added: object[] = [],
        changed: object[] = [],
        seen = new Map<string, number>()
      for (const [index, { id, values }] of input.records.entries()) {
        const all = read(base, table, values, make)
        if (isRefusal(all)) return refuse(all.refused, `Record ${index + 1}: ${all.message}`)
        const given = Object.fromEntries(all.map(([field, value]) => [field.id, value])),
          found = match(given)
        if (isRefusal(found)) return refuse(found.refused, `Record ${index + 1}: ${found.message}`)
        const key = found?.id ?? JSON.stringify(fields.map((field) => given[field.id] ?? null)),
          earlier = seen.get(key)
        if (earlier !== undefined)
          return refuse('invalid', `Records ${earlier} and ${index + 1} are the same one. Send it once`)
        seen.set(key, index + 1)
        if (found === undefined) added.push({ ...(id === undefined ? {} : { id }), values })
        else changed.push({ id: found.id, values })
      }
      const about = { table: table.id, newOptions: input.newOptions }
      return chain(base, [
        ...(changed.length === 0 ? [] : [recordStep('setValues', { ...about, records: changed }, context)]),
        ...(added.length === 0 ? [] : [recordStep('addRecords', { ...about, records: added }, context)]),
      ])
    },
  ),
  edit(
    {
      name: 'mergeRecords',
      says: 'Make one record of several that are about the same thing. Links and comments move to the one that stays, except where a link takes only one record',
      example: { table: 'People', keep: 'r_1', records: ['r_2'], take: { Phone: 'r_2' } },
    },
    {
      table: tableKey,
      keep: recordKey.annotate({ description: 'The record that stays' }),
      records: list(recordKey, 100, 1).annotate({ description: 'The records that go into it' }),
      take: Schema.optional(Schema.Record(Schema.String, recordKey)).annotate({
        description:
          'Field names or IDs, each with the record whose value is kept. Other fields keep the value of the record that stays, or the first one there is if that is blank',
      }),
    },
    (puts, input, context) => {
      const { base } = puts,
        table = tableIn(base, input.table)
      if (isRefusal(table)) return table
      const gone = new Set(input.records)
      if (gone.has(input.keep)) return refuse('invalid', 'The record that stays cannot be one of those that go')
      const rows: Row[] = []
      for (const id of [input.keep, ...gone]) {
        const row = table.records[id]
        if (row === undefined) return refuse('not_there', `There is no record ${id} in ${table.name}`)
        rows.push(row)
      }
      const take = new Map<string, Row>()
      for (const [name, id] of Object.entries(input.take ?? {})) {
        const field = find('field', table.fields, name),
          from = rows.find((row) => row.id === id)
        if (isRefusal(field)) return field
        if (isWorkedOut(field)) return refuse('invalid', `${field.name} is worked out by itself`)
        if (field.kind === 'link') return refuse('invalid', `${field.name} is a link, and all links are kept`)
        if (from === undefined) return refuse('invalid', `${id} is not one of the records to merge`)
        take.set(field.id, from)
      }
      /** Where only one link fits, it is that of the record that stays, or the first there is. */
      const linksOf = (field: FieldOf<'link'>): readonly string[] => {
        const all = rows.map((row) => linked(base, field, row))
        return field.single === true ? (all.find(({ length }) => length > 0) ?? []) : [...new Set(all.flat())]
      }
      const changed: string[] = []
      for (const field of Object.values(table.fields)) {
        if (isWorkedOut(field)) continue
        const at = `tables/${table.id}/records/${input.keep}/values/${field.id}`
        if (field.kind !== 'link') {
          const from = take.get(field.id) ?? rows.find(({ values }) => values[field.id] !== undefined),
            value = from?.values[field.id] ?? null
          if (!same(puts.now(at), value)) changed.push(field.id)
          puts.set(at, value)
        } else {
          const all = linksOf(field)
          if (all.length !== (rows[0] === undefined ? 0 : linked(base, field, rows[0]).length)) changed.push(field.id)
          if (field.holds) puts.set(at, all.length === 0 ? null : [...all])
        }
      }
      noteChange(puts, table, input.keep, changed, context)
      for (const id of gone) puts.set(`tables/${table.id}/records/${id}`, null)
      // Whatever links to a record that goes now links to the one that stays.
      for (const source of Object.values(base.tables))
        for (const field of Object.values(source.fields)) {
          if (field.kind !== 'link' || !field.holds || field.table !== table.id) continue
          const mirror = table.fields[field.mirror],
            // Only set where the record that stays takes one link and has to leave the others.
            fits = mirror?.kind === 'link' && mirror.single === true ? linksOf(mirror) : undefined
          for (const row of Object.values(source.records)) {
            if (source.id === table.id && gone.has(row.id)) continue
            const at = `tables/${source.id}/records/${row.id}/values/${field.id}`,
              now = puts.now(at)
            if (!Array.isArray(now) || !now.some((id) => gone.has(id as string))) continue
            const next = new Set((now as readonly string[]).map((id) => (gone.has(id) ? input.keep : id)))
            // Two records that linked to each other do not leave one that links to itself.
            if (row.id === input.keep && source.id === table.id && !linked(base, field, row).includes(row.id))
              next.delete(row.id)
            if (fits !== undefined && !fits.includes(row.id)) next.delete(input.keep)
            puts.set(at, next.size === 0 ? null : [...next])
          }
        }
      for (const comment of Object.values(base.comments))
        if (comment.table === table.id && gone.has(comment.record))
          puts.set(`comments/${comment.id}/record`, input.keep)
      return undefined
    },
  ),
]
