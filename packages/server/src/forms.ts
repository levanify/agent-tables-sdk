/** Only while the edges move. */
import { isRefusal, type Refusal } from '@agent-tables/engine'
import { Effect, Exit, type ManagedRuntime, Scope } from 'effect'
import { type Promised, promised } from './live.ts'
import { runner } from './old-core.ts'
import type { FileLimits } from './rules/files.ts'
import { type Door, mostFor, Forms as Service } from './services/forms.ts'

export { type Door, formPassword } from './services/forms.ts'
export type Forms = Omit<Promised<Service['Service']>, 'startUpload'> & {
  /** Gives a function to call when the file is here or has failed. */
  readonly startUpload: (
    door: Door,
    field: string,
    size: number | undefined,
    visitor: string,
  ) => Promise<(() => void) | Refusal>
}
export const oldForms = <I extends Service>(
  runtime: ManagedRuntime.ManagedRuntime<I, never>,
  limits: FileLimits,
): Forms => {
  const own = runtime as unknown as ManagedRuntime.ManagedRuntime<Service, never>,
    known = { mostInFile: mostFor(limits) }
  return promised(own, Service, {
    ...known,
    startUpload: (door: Door, field: string, size: number | undefined, visitor: string) =>
      Effect.runPromise(Scope.make()).then(async (scope) => {
        const no = await runner(own)(
          Effect.flatMap(Service, (forms) => forms.startUpload(door, field, size, visitor)).pipe(Scope.provide(scope)),
        )
        const end = () => void Effect.runFork(Scope.close(scope, Exit.void))
        if (isRefusal(no)) end()
        return isRefusal(no) ? no : end
      }),
  } as never) as unknown as Forms
}
