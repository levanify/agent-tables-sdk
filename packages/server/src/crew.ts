import { type Pretender, pretendPeople } from '@agent-access/client/testing'
import { peopleOf } from './index.ts'

type App = { readonly request: (path: string, init: RequestInit) => Response | Promise<Response> }

/** For tests: a company whose people have only what is shared with them. */
export function crew(origin: string) {
  const people = pretendPeople(peopleOf(origin)),
    home = people.organization('Studio')
  /** Shares as the dialog does. `by` is the cookie of an owner. */
  const shareWith = async (
    app: App,
    by: string,
    base: string,
    principal: string,
    role: string | null,
  ): Promise<number> => {
    const { status } = await app.request(`/api/bases/${base}/sharing`, {
      method: role === null ? 'DELETE' : 'POST',
      headers: { Cookie: by, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ principal, ...(role === null ? {} : { role }) }),
    })
    return status
  }
  return {
    ...{ people, home, shareWith },
    share: (app: App, by: string, base: string, who: Pretender, role: string | null) =>
      shareWith(app, by, base, who.in(home), role),
    join: (name: string) => people.person(name, home),
    /** What an agent sends that somebody allowed everything, or only to read. */
    agent: (who: Pretender, mayEdit = true) =>
      people.allow(who.id, { scopes: mayEdit ? ['read', 'write', 'publish'] : ['read'] }),
  }
}
