import { type Field, isByAi, type Row, type Table } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { type AiHome, aiCellNow } from '../ai-host.ts'
import { PopupPress } from '../controls/popup.tsx'
import { Press } from '../controls/press.tsx'
import type { BaseHost } from '../host.ts'
import { messageOf, useResource } from '../resource.ts'
import { say } from '../words/say.ts'

const icons = { idle: 'robot', waiting: 'clock', problem: 'warning' } as const
const names = () => ({ idle: say('AI'), waiting: say('Waiting for AI'), problem: say('AI had a problem') }) as const
interface AiPlace {
  readonly host: BaseHost
  readonly ai: AiHome
  readonly table: Table
  readonly row: Row
  readonly field: Field
  readonly mayEdit: boolean
}
/** How AI stands with a value, and what can be done about it. */
export function AiLine({
  host,
  ai,
  table,
  row,
  field,
  mayEdit,
  after,
}: AiPlace & { readonly after?: () => void }): ReactNode {
  const { value: now } = useResource(ai.now),
    { is, says } = aiCellNow(now, table, row, field)
  const doing = (work: Promise<void>) => {
    after?.()
    void work.catch((error: unknown) => host.say(messageOf(error)))
  }
  return (
    <div className="at-ai-line">
      <p className={is === 'problem' ? 'ao-wrong' : 'ao-quiet'}>{says}</p>
      {!mayEdit || now?.isOn !== true ? null : (
        <span className="ao-sides">
          {is === 'waiting' ? null : (
            <Press
              icon="robot"
              look="plain"
              says={
                is === 'problem'
                  ? say('Try again')
                  : isByAi(row, field.id)
                    ? say('Write again with AI')
                    : say('Write with AI')
              }
              onPress={() => doing(ai.run(table.id, field.id, [row.id]))}
            />
          )}
          {is === 'idle' ? null : (
            <Press
              look="plain"
              says={is === 'waiting' ? say('Do not wait') : say('Clear')}
              onPress={() => doing(ai.stop(table.id, field.id, [row.id]))}
            />
          )}
        </span>
      )}
    </div>
  )
}
/** The same behind a small button, for a cell. */
export function AiPress(place: AiPlace): ReactNode {
  const { value: now } = useResource(place.ai.now),
    { is } = aiCellNow(now, place.table, place.row, place.field)
  return (
    <span className="at-ai" data-is={is}>
      <PopupPress icon={icons[is]} says={names()[is]} label={`${names()[is]}: ${place.field.name}`} shown={false}>
        {(close) => <AiLine {...place} after={close} />}
      </PopupPress>
    </span>
  )
}
