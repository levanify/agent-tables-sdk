import type { Scope, Step } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { Text } from './form.tsx'
import { MixedText, type StepNames } from './workflow-mixed.tsx'

type Script = Step & { readonly kind: 'script' }
export function ScriptEditor({
  scope,
  names,
  step,
  change,
}: {
  readonly scope: Scope
  readonly names: StepNames
  readonly step: Script
  readonly change: (step: Script) => void
}): ReactNode {
  const { input, code } = step
  const setInput = (next: Readonly<Record<string, string>>) => change({ ...step, input: next })
  const rename = (old: string, name: string) =>
    setInput(Object.fromEntries(Object.entries(input).map(([key, value]) => [key === old ? name : key, value])))
  return (
    <>
      {Object.entries(input).map(([name, value], at) => {
        const { [name]: _gone, ...rest } = input
        return (
          <div key={`${at} ${name}`} className="at-header-row">
            <Text says={say('Value called')} value={name} save={(next) => next !== '' && rename(name, next)} />
            <MixedText
              says={say('What {name} is', { name })}
              value={value}
              scope={scope}
              names={names}
              save={(next) => setInput({ ...input, [name]: next })}
            />
            <IconPress icon="close" says={say('Remove {name}', { name })} onPress={() => setInput(rest)} />
          </div>
        )
      })}
      <div>
        <Press
          icon="plus"
          says={say('Give it a value')}
          onPress={() => {
            let name = 'value'
            for (let count = 2; input[name] !== undefined; count++) name = `value${count}`
            setInput({ ...input, [name]: '' })
          }}
        />
      </div>
      <label className="ao-field">
        JavaScript
        <textarea
          key={code}
          className="ao-input at-code"
          rows={8}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          defaultValue={code}
          onBlur={(event) => {
            if (event.currentTarget.value !== code) change({ ...step, code: event.currentTarget.value })
          }}
        />
      </label>
      <p className="ao-quiet">
        {say(
          'It finds the values in input, such as input.value, and leaves what later steps can use in output. It has a second, and cannot reach the network.',
        )}
      </p>
    </>
  )
}
