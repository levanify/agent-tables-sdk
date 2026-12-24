export const roles = ['viewer', 'commenter', 'editor', 'owner'] as const
export type Role = (typeof roles)[number]
export const atLeast = (has: Role, needs: Role): boolean => roles.indexOf(has) >= roles.indexOf(needs)

export type Reason =
  | 'invalid'
  | 'no_change'
  | 'not_there'
  | 'changed_since'
  | 'not_allowed'
  | 'too_large'
  | 'too_many'
  | 'signed_out'
  | 'needs_password'
/** Why something was not done, in words a person or an agent can act on. */
export class Refusal {
  readonly refused: Reason
  readonly message: string
  constructor(refused: Reason, message: string) {
    this.refused = refused
    this.message = message
  }
}
export const refuse = (refused: Reason, message: string): Refusal => new Refusal(refused, message)
export const isRefusal = (value: unknown): value is Refusal => value instanceof Refusal
