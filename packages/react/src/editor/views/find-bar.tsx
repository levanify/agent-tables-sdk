import type { ReactNode, Ref } from 'react'
import { IconPress } from '../../controls/press.tsx'
import { say, sayCount } from '../../words/say.ts'

/** What the search box above the grid asks of it. */
export interface Find {
  /** What to look for. Empty looks for nothing. */
  readonly words: string
  /** The fields of each record that have the words in them, the hidden ones included. */
  readonly found: ReadonlyMap<string, readonly string[]>
  /** Whether records without a match are hidden. */
  readonly hides: boolean
  readonly setHides: (hides: boolean) => void
  /** The grid puts the step to the next or previous match here, for the keys of the search box. */
  readonly step: Ref<(way: 1 | -1) => void>
}
/** How many matches there are, which one is chosen, and the way to the others. */
export function FindBar({
  find: { hides, setHides },
  count,
  at,
  step,
}: {
  readonly find: Find
  readonly count: number
  /** Which match is chosen, from 0. Below 0 is none. */
  readonly at: number
  readonly step: (way: 1 | -1) => void
}): ReactNode {
  return (
    <div className="at-find" role="group" aria-label={say('Matches of the search')}>
      <label className="at-tick">
        <input type="checkbox" checked={hides} onChange={(event) => setHides(event.currentTarget.checked)} />
        {say('Hide other records')}
      </label>
      <span className="ao-spread" />
      <output>
        {count === 0
          ? say('No match in the fields shown')
          : at < 0
            ? sayCount(count, '{count} match', '{count} matches')
            : say('{at} of {count}', { at: at + 1, count })}
      </output>
      <IconPress icon="up" says={say('Previous match (Shift+Enter)')} off={count === 0} onPress={() => step(-1)} />
      <IconPress icon="down" says={say('Next match (Enter)')} off={count === 0} onPress={() => step(1)} />
    </div>
  )
}
