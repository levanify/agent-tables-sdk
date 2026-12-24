import { asNumber, type Fns, finite, numbers as numbersIn, numeric } from './plain.ts'

/** 4.35 * 100 is 434.99999999999994, which counts as 435 here. */
const near = (value: number): number => {
  const whole = Math.round(value)
  return Math.abs(value - whole) <= Math.abs(value) * 1e-15 ? whole : value
}
const exact = (value: number): number => Number.parseFloat(value.toPrecision(15))
const stepped = (round: (value: number) => number) =>
  numeric((value = 0, step = 1) => exact(round(near(value / Math.abs(step))) * Math.abs(step)))
const toDigits = (round: (value: number) => number) =>
  numeric((value = 0, digits = 0) => {
    const by = 10 ** Math.max(-10, Math.min(10, Math.trunc(digits)))
    return exact((Math.sign(value) * round(near(Math.abs(value) * by))) / by)
  })
const awayTo = (first: 0 | 1) =>
  numeric((value = 0) => {
    const size = Math.max(first, first + 2 * Math.ceil((near(Math.abs(value)) - first) / 2))
    return value < 0 ? -size : size
  })

export const numberFns: Fns = {
  SUM: {
    takes: 'number, [more numbers]',
    says: 'Adds the numbers up.',
    example: 'SUM(1, 2, 3)',
    gives: '6',
    least: 1,
    most: 50,
    spreads: true,
    run: (args) => numbersIn(args).reduce((a, b) => a + b, 0),
  },
  AVERAGE: {
    takes: 'number, [more numbers]',
    says: 'The average of the numbers. Blanks do not count.',
    example: 'AVERAGE(2, 4, 9)',
    gives: '5',
    least: 1,
    most: 50,
    over: (lists) => {
      const all = numbersIn(lists.flat())
      return all.length === 0 ? null : finite(exact(all.reduce((a, b) => a + b, 0) / all.length))
    },
  },
  MIN: {
    takes: 'number, [more numbers]',
    says: 'The smallest number.',
    example: 'MIN(4, 2, 9)',
    gives: '2',
    least: 1,
    most: 50,
    spreads: true,
    run: (args) => finite(numbersIn(args).reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY)),
  },
  MAX: {
    takes: 'number, [more numbers]',
    says: 'The largest number.',
    example: 'MAX(4, 2, 9)',
    gives: '9',
    least: 1,
    most: 50,
    spreads: true,
    run: (args) => finite(numbersIn(args).reduce((a, b) => Math.max(a, b), Number.NEGATIVE_INFINITY)),
  },
  COUNT: {
    takes: 'value, [more values]',
    says: 'How many of the values are numbers.',
    example: 'COUNT(1, 2, "three")',
    gives: '2',
    least: 1,
    most: 50,
    over: (lists) => lists.flat().filter((value) => typeof value === 'number').length,
  },
  COUNTA: {
    takes: 'value, [more values]',
    says: 'How many of the values are not blank.',
    example: 'COUNTA(1, "", "three")',
    gives: '2',
    least: 1,
    most: 50,
    over: (lists) => lists.flat().filter((value) => value !== null && value !== '').length,
  },
  COUNTALL: {
    takes: 'value, [more values]',
    says: 'How many values there are, blanks too.',
    example: 'COUNTALL(1, "", "three")',
    gives: '3',
    least: 1,
    most: 50,
    over: (lists) => lists.flat().length,
  },
  ROUND: {
    takes: 'number, [decimals]',
    says: 'Rounds to the nearest number with so many decimals.',
    example: 'ROUND(3.456, 2)',
    gives: '3.46',
    least: 1,
    most: 2,
    run: ([value, digits]) => {
      const number = asNumber(value),
        by = 10 ** Math.max(-10, Math.min(10, Math.trunc(asNumber(digits) ?? 0)))
      return number === null ? null : finite((Math.sign(number) * Math.round(Math.abs(number) * by * (1 + 2e-16))) / by)
    },
  },
  ROUNDUP: {
    takes: 'number, [decimals]',
    says: 'Rounds away from zero.',
    example: 'ROUNDUP(1.21, 1)',
    gives: '1.3',
    least: 1,
    most: 2,
    run: toDigits(Math.ceil),
  },
  ROUNDDOWN: {
    takes: 'number, [decimals]',
    says: 'Rounds towards zero.',
    example: 'ROUNDDOWN(1.29, 1)',
    gives: '1.2',
    least: 1,
    most: 2,
    run: toDigits(Math.floor),
  },
  CEILING: {
    takes: 'number, [step]',
    says: 'Rounds up to a multiple of the step, which is 1 if left out.',
    example: 'CEILING(1.01, 0.1)',
    gives: '1.1',
    least: 1,
    most: 2,
    run: stepped(Math.ceil),
  },
  FLOOR: {
    takes: 'number, [step]',
    says: 'Rounds down to a multiple of the step, which is 1 if left out.',
    example: 'FLOOR(1.99, 0.1)',
    gives: '1.9',
    least: 1,
    most: 2,
    run: stepped(Math.floor),
  },
  INT: {
    takes: 'number',
    says: 'The largest whole number that is not above it.',
    example: 'INT(-1.99)',
    gives: '-2',
    least: 1,
    most: 1,
    run: numeric(Math.floor),
  },
  EVEN: {
    takes: 'number',
    says: 'The nearest even number, away from zero.',
    example: 'EVEN(2.2)',
    gives: '4',
    least: 1,
    most: 1,
    run: awayTo(0),
  },
  ODD: {
    takes: 'number',
    says: 'The nearest odd number, away from zero.',
    example: 'ODD(1.1)',
    gives: '3',
    least: 1,
    most: 1,
    run: awayTo(1),
  },
  ABS: {
    takes: 'number',
    says: 'The number without its minus sign.',
    example: 'ABS(-5)',
    gives: '5',
    least: 1,
    most: 1,
    run: numeric(Math.abs),
  },
  MOD: {
    takes: 'number, divisor',
    says: 'What is left after dividing. It has the sign of the divisor.',
    example: 'MOD(7, 5)',
    gives: '2',
    least: 2,
    most: 2,
    run: numeric((value = 0, by = 0) => value - by * Math.floor(value / by)),
  },
  POWER: {
    takes: 'number, power',
    says: 'The number to a power.',
    example: 'POWER(3, 2)',
    gives: '9',
    least: 2,
    most: 2,
    run: numeric((value = 0, power = 0) => value ** power),
  },
  SQRT: {
    takes: 'number',
    says: 'The square root.',
    example: 'SQRT(100)',
    gives: '10',
    least: 1,
    most: 1,
    run: numeric(Math.sqrt),
  },
  EXP: {
    takes: 'power',
    says: 'The number e to a power.',
    example: 'ROUND(EXP(1), 3)',
    gives: '2.718',
    least: 1,
    most: 1,
    run: numeric(Math.exp),
  },
  LOG: {
    takes: 'number, [base]',
    says: 'The logarithm, to base 10 if left out.',
    example: 'LOG(1024, 2)',
    gives: '10',
    least: 1,
    most: 2,
    run: numeric((value = 0, base = 10) => exact(Math.log(value) / Math.log(base))),
  },
  VALUE: {
    takes: 'text',
    says: 'Reads text such as "$1,200" or "15%" as a number.',
    example: 'VALUE("$1,200.50") + 1',
    gives: '1201.5',
    least: 1,
    most: 1,
    run: ([value]) => {
      if (typeof value !== 'string') return asNumber(value)
      const text = value.replaceAll(/[\s,\p{Sc}]/gu, '')
      if (text === '') return null
      const number = asNumber(text.endsWith('%') ? text.slice(0, -1) : text)
      return number === null ? undefined : text.endsWith('%') ? exact(number / 100) : number
    },
  },
}
