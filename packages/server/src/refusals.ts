import type { Reason, Refusal } from '@agent-tables/engine'

const statuses: Readonly<Record<Reason, 400 | 401 | 403 | 404 | 409 | 413 | 429>> = {
  invalid: 400,
  no_change: 400,
  signed_out: 401,
  not_allowed: 403,
  not_there: 404,
  changed_since: 409,
  too_large: 413,
  too_many: 429,
  needs_password: 401,
}
export const statusOf = ({ refused }: Refusal) => statuses[refused]
