import type { Color, Role } from '@agent-tables/engine'
import { say } from './say.ts'

/** What people see of the roles. The ones in the data stay English. */
export const roleNames = (): Readonly<Record<Role, string>> => ({
  viewer: say('viewer'),
  commenter: say('commenter'),
  editor: say('editor'),
  owner: say('owner'),
})
export const colorNames = (): Readonly<Record<Color, string>> => ({
  gray: say('gray'),
  red: say('red'),
  orange: say('orange'),
  yellow: say('yellow'),
  green: say('green'),
  teal: say('teal'),
  blue: say('blue'),
  purple: say('purple'),
  pink: say('pink'),
})
