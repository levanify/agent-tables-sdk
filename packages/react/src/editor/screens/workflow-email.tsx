import type { Scope, Step } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { say } from '../../words/say.ts'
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
          {say(
            'This server has no mail set up, so nothing is sent yet. Whoever runs it can set SMTP_URL and MAIL_FROM.',
          )}
        </p>
      )}
      <MixedText
        {...shared}
        says={say('Send to')}
        value={step.to}
        hint={say('{example}, or insert an email or person field', { example: 'ada@example.com' })}
        save={(to) => change({ ...step, to })}
      />
      <p className="ao-quiet">{say('Commas go between addresses. Each person gets an email of their own.')}</p>
      <MixedText
        {...shared}
        says={say('Subject')}
        value={step.subject}
        save={(subject) => change({ ...step, subject })}
      />
      <MixedText {...shared} says={say('Text')} rows={5} value={step.text} save={(text) => change({ ...step, text })} />
    </>
  )
}
