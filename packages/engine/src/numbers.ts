/** What stands before the decimals: a point in 1,234.5 and a comma in 1.234,5. */
export type DecimalSign = '.' | ','

/** The sign that this number has before its decimals. Undefined where it can be read both ways, as 1,250 can. */
function signIn(text: string): DecimalSign | undefined {
  const marks = [...text].filter((letter) => letter === '.' || letter === ','),
    [first, second] = marks
  if (first === undefined) return undefined
  if (second === undefined) return /(?:^|\D)[1-9]\d{0,2}[.,]\d{3}(?![\de])/i.test(text) ? undefined : first
  // Only thousands have several of the same.
  return new Set(marks).size > 1 ? marks.at(-1) : first === '.' ? ',' : '.'
}
/** The sign that a whole column uses. Undefined if it does not say, or if it uses both. */
export function decimalSignOf(column: readonly unknown[]): DecimalSign | undefined {
  const signs = new Set(column.flatMap((text) => (typeof text === 'string' ? (signIn(text) ?? []) : []))),
    [only] = signs
  return signs.size === 1 ? only : undefined
}
/** Digits as a program writes them: no sign between thousands, and a point before the decimals. */
export function plainDigits(text: string, sign: DecimalSign = signIn(text) ?? '.'): string | undefined {
  const [whole = '', decimals, more] = text.split(sign),
    isGrouped = /[.,]/.test(whole)
  if (more !== undefined || (decimals !== undefined && /[.,]/.test(decimals))) return undefined
  // 12,34,567 is how India writes it.
  if (isGrouped && !/^[-+]?\d{1,3}(?:\.\d{3})+$|^[-+]?\d{1,3}(?:,\d{2,3})*,\d{3}$/.test(whole)) return undefined
  return `${whole.replaceAll(/[.,]/g, '')}${decimals === undefined ? '' : `.${decimals}`}`
}
