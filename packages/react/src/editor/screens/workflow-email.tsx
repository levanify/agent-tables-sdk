import type { Scope, Step } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { MixedText, type StepNames } from './workflow-mixed.tsx'

type Email = Step & { readonly kind: 'email' }
export function EmailEditor({
  canMail,
  scope,
  names,
  step,
  change,
}: {
  readonly canMail: boolean
  readonly scope: Scope
  readonly names: StepNames
  readonly step: Email
  readonly change: (step: Email) => void
}): ReactNode {
  const shared = { scope, names }
  return (
    <>
      {canMail ? null : (
        <p className="ao-wrong">
          This server has no mail set up, so nothing is sent yet. Whoever runs it can set SMTP_URL and MAIL_FROM.
        </p>
      )}
      <MixedText
        {...shared}
        says="To"
        value={step.to}
        hint="ada@example.com, or insert an email or person field"
        save={(to) => change({ ...step, to })}
      />
      <p className="ao-quiet">Commas go between addresses. Each person gets an email of their own.</p>
      <MixedText {...shared} says="Subject" value={step.subject} save={(subject) => change({ ...step, subject })} />
      <MixedText {...shared} says="Text" rows={5} value={step.text} save={(text) => change({ ...step, text })} />
    </>
  )
}
