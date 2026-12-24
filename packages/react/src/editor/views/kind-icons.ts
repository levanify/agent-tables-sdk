import type { Kind } from '@agent-tables/engine'
import type { IconName } from '../../controls/icon.tsx'

export const kindIcons: Readonly<Record<Kind, IconName>> = {
  text: 'textBox',
  long: 'alignLeft',
  number: 'thousands',
  choice: 'down',
  choices: 'bullets',
  date: 'calendar',
  checkbox: 'check',
  rating: 'star',
  email: 'mail',
  url: 'link',
  phone: 'phone',
  link: 'share',
  rollup: 'sum',
  formula: 'formula',
  counter: 'numbers',
  madeAt: 'history',
  madeBy: 'people',
}
