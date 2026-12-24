import { say } from '@agent-tables/react'
import { Component, type ReactNode } from 'react'

/** Shown when the page breaks, in place of nothing at all. Saved work is on the server. */
export class Mishap extends Component<{ readonly children: ReactNode }, { readonly broken: boolean }> {
  override state = { broken: false }
  static getDerivedStateFromError(): { readonly broken: boolean } {
    return { broken: true }
  }
  override render(): ReactNode {
    if (!this.state.broken) return this.props.children
    return (
      <main className="ao aw-door">
        <h1>{say('Something went wrong')}</h1>
        <p role="alert">{say('This page stopped working. What was saved is still there.')}</p>
        <button type="button" className="ao-press" data-look="main" onClick={() => location.reload()}>
          {say('Load it again')}
        </button>
      </main>
    )
  }
}
