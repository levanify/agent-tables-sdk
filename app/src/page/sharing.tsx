import type { AgentShare } from '@agent-access/client/share-element'
import '@agent-access/client/share-element'
import { Press, say } from '@agent-tables/react'
import { type ReactNode, type Ref, useRef } from 'react'

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'agent-share': { readonly src: string; readonly className: string; readonly ref: Ref<AgentShare> }
    }
  }
}
/** Our own button, before the dialog that all Agent products share. */
export function Sharing({ base }: { readonly base: string }): ReactNode {
  const dialog = useRef<AgentShare>(null)
  return (
    <>
      <Press icon="share" says={say('Share')} look="plain" onPress={() => void dialog.current?.open()} />
      <agent-share ref={dialog} className="aw-share" src={`/api/bases/${base}/sharing`} />
    </>
  )
}
