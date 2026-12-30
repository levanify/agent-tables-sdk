/** Edits that delete a thing of a base by its name. */
import type { Dashboard, Form, Workflow } from '../model.ts'
import { isRefusal } from '../refusal.ts'
import { find } from '../values.ts'
import { edit, key } from './edit.ts'

export const deleting = (thing: 'form' | 'dashboard' | 'workflow') =>
  edit(
    {
      name: `delete${thing[0]?.toUpperCase()}${thing.slice(1)}`,
      says: `Delete a ${thing}`,
      example: { [thing]: `The ${thing}` },
    },
    { [thing]: key } as Record<string, typeof key>,
    (puts, input) => {
      const found = find(
        thing,
        puts.base[`${thing}s`] as Readonly<Record<string, Form | Dashboard | Workflow>>,
        String(input[thing]),
      )
      if (isRefusal(found)) return found
      puts.set(`${thing}s/${found.id}`, null)
      return undefined
    },
  )
