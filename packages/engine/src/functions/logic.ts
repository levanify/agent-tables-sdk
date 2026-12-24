import { asText, compare, type Fns, isTrue } from './plain.ts'

export const logic: Fns = {
  IF: {
    takes: 'test, value if true, [value if false]',
    says: 'Gives one value when the test is true, and the other when it is not.',
    example: 'IF(2 > 1, "yes", "no")',
    gives: 'yes',
    least: 2,
    most: 3,
    late: ([test, yes, no]) => (test !== undefined && isTrue(test()) ? yes : no)?.() ?? null,
  },
  SWITCH: {
    takes: 'value, pattern, result, [more patterns and results], [default]',
    says: 'Gives the result beside the first pattern that is equal to the value.',
    example: 'SWITCH(2, 1, "one", 2, "two", "many")',
    gives: 'two',
    least: 3,
    most: 200,
    late: ([value, ...rest]) => {
      const wanted = value?.() ?? null
      let at = 0
      for (; at + 1 < rest.length; at += 2)
        if (compare(wanted, rest[at]?.() ?? null) === 0) return rest[at + 1]?.() ?? null
      return rest[at]?.() ?? null
    },
  },
  AND: {
    takes: 'value, [more values]',
    says: 'True when every value is true.',
    example: 'AND(1 < 2, 2 < 3)',
    gives: 'true',
    least: 1,
    most: 50,
    run: (args) => args.every(isTrue),
  },
  OR: {
    takes: 'value, [more values]',
    says: 'True when at least one value is true.',
    example: 'OR(1 > 2, 2 < 3)',
    gives: 'true',
    least: 1,
    most: 50,
    run: (args) => args.some(isTrue),
  },
  XOR: {
    takes: 'value, [more values]',
    says: 'True when an odd number of values are true.',
    example: 'XOR(TRUE, FALSE, FALSE)',
    gives: 'true',
    least: 1,
    most: 50,
    run: (args) => args.filter(isTrue).length % 2 === 1,
  },
  NOT: {
    takes: 'value',
    says: 'True when the value is not.',
    example: 'NOT(1 > 2)',
    gives: 'true',
    least: 1,
    most: 1,
    run: ([value]) => !isTrue(value),
  },
  TRUE: { takes: '', says: 'True.', example: 'TRUE()', gives: 'true', least: 0, most: 0, run: () => true },
  FALSE: { takes: '', says: 'Not true.', example: 'FALSE()', gives: 'false', least: 0, most: 0, run: () => false },
  BLANK: { takes: '', says: 'Nothing.', example: 'BLANK()', gives: '', least: 0, most: 0, run: () => null },
  ERROR: {
    takes: '',
    says: 'Makes the whole formula an error, shown as #ERROR!.',
    example: 'IF(1 > 0, ERROR(), "fine")',
    gives: '#ERROR!',
    least: 0,
    most: 0,
    late: (_args, trouble) => {
      trouble.make()
      return null
    },
  },
  ISERROR: {
    takes: 'value',
    says: 'True when working out the value goes wrong, such as dividing by zero.',
    example: 'IF(ISERROR(2 / 0), "cannot divide", 2 / 0)',
    gives: 'cannot divide',
    least: 1,
    most: 1,
    late: ([value], trouble) => value !== undefined && trouble.isIn(value),
  },
  CONTAINS: {
    takes: 'text, part',
    says: 'True when the part is somewhere in the text, in capitals or not.',
    example: 'CONTAINS("Blue whale", "WHALE")',
    gives: 'true',
    least: 2,
    most: 2,
    run: ([value, part]) => asText(value).toLowerCase().includes(asText(part).toLowerCase()),
  },
}
