import type { Refusal } from '@agent-tables/engine'

const statuses: Readonly<Record<string, 403 | 404 | 409 | 413 | 429>> = {
  not_allowed: 403,
  not_there: 404,
  changed_since: 409,
  too_large: 413,
  too_many: 429,
}
export const statusOf = ({ refused }: Refusal): 400 | 403 | 404 | 409 | 413 | 429 => statuses[refused] ?? 400
