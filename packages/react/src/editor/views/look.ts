import type { Scale } from '@agent-tables/engine'

/** What a person looks at in a view that has time in it. It is not saved, and goes along when the view is printed. */
export interface Look {
  readonly scale?: Scale | undefined
  /** The first day of a timeline, or a day of a calendar. Around today without it. */
  readonly day?: number | undefined
  readonly showsPath?: boolean | undefined
}
