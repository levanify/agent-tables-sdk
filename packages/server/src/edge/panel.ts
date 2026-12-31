import { readFileSync } from 'node:fs'
import { panelPage } from '@agent-kit/product/page'

/** The table beside a chat, which `read_base` opens. The page around the script comes from Agent Kit. */
export const panel = panelPage(
  'agent-tables',
  'Tables',
  readFileSync(new URL('../../panel/tables.js', import.meta.url), 'utf8'),
)
