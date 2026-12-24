import { aheadOf } from '../schedule.ts'
import {
  addTo,
  addWorkdays,
  aheadIn,
  between,
  dateText,
  dayLong,
  distance,
  type Moment,
  momentOf,
  readAs,
  startOf,
  type Unit,
  unitNames,
  unitOf,
  weekNumber,
  workdaysBetween,
  written,
} from './day.ts'
import { asNumber, asText, type Fn, type Fns, isBlank, type Place, type Plain, type Worked } from './plain.ts'

type Run = (args: readonly Plain[], here: Place) => Worked
/** A blank date gives a blank, and what is not a date is an error. */
const withDate =
  (work: (date: Moment, args: readonly Plain[], here: Place) => Worked): Run =>
  (args, here) => {
    const date = momentOf(args[0])
    return date === null || date === undefined ? date : work(date, args, here)
  }
const withDates = (work: (first: Moment, second: Moment, args: readonly Plain[]) => Worked): Run =>
  withDate((first, args) => {
    const second = momentOf(args[1])
    return second === null || second === undefined ? second : work(first, second, args)
  })
const part = (says: string, example: string, gives: string, read: (date: Date) => number): Fn => ({
  takes: 'date',
  says,
  example,
  gives,
  least: 1,
  most: 1,
  run: withDate(({ time }) => read(new Date(time))),
})
const checkUnit =
  (at: number): NonNullable<Fn['check']> =>
  (args) =>
    args[at] === undefined || isBlank(args[at]) || unitOf(args[at]) !== undefined
      ? undefined
      : `"${asText(args[at])}" is not a unit of time. There are ${unitNames}`
const unitIn = (value: Plain | undefined): Unit | undefined => (isBlank(value) ? 's' : unitOf(value))
const mondayOr = (value: Plain | undefined): 0 | 1 => (asText(value).trim().toLowerCase() === 'monday' ? 1 : 0)
const dayOf = ({ time }: Moment): number => Math.floor(time / dayLong)
/** Days off come as dates with commas between them. */
function daysOff(value: Plain | undefined): readonly number[] | undefined {
  if (isBlank(value)) return []
  const days = asText(value)
    .split(',')
    .map((text) => momentOf(text))
  return days.includes(undefined)
    ? undefined
    : [...new Set(days.flatMap((day) => (day === null || day === undefined ? [] : [dayOf(day)])))].sort((a, b) => a - b)
}
const now = ({ clock, zone }: Place): Moment => {
  const time = clock()
  return { time, ahead: aheadOf(zone, time), hasTime: true }
}
const fromNow: Run = withDate((date, _args, here) => distance(date.time, here.clock()))

export const dates: Fns = {
  TODAY: {
    takes: '',
    says: 'The date of today, in the time zone of the base.',
    example: 'TODAY()',
    least: 0,
    most: 0,
    run: (_args, here) => dateText({ ...now(here), hasTime: false }),
  },
  NOW: {
    takes: '',
    says: 'The date and time of now, in the time zone of the base, to the minute.',
    example: 'NOW()',
    least: 0,
    most: 0,
    run: (_args, here) => dateText(now(here)),
  },
  DATEADD: {
    takes: 'date, count, unit',
    says: `Adds a count of ${unitNames}.`,
    example: 'DATEADD("2019-07-10", 10, "days")',
    gives: '2019-07-20',
    least: 3,
    most: 3,
    check: checkUnit(2),
    run: withDate((date, [, count, unit]) => {
      const number = asNumber(count),
        size = unitIn(unit)
      if (number === null && isBlank(count)) return null
      return number === null || size === undefined ? undefined : dateText(addTo(date, number, size))
    }),
  },
  DATETIME_DIFF: {
    takes: 'later date, earlier date, [unit]',
    says: 'How many whole units lie between two dates. In seconds if the unit is left out.',
    example: 'DATETIME_DIFF("04/06/2019 12:00", "04/05/2019 11:00", "hours")',
    gives: '25',
    least: 2,
    most: 3,
    check: checkUnit(2),
    run: withDates((to, from, [, , unit]) => {
      const size = unitIn(unit)
      return size === undefined ? undefined : between(to.time, from.time, size)
    }),
  },
  DATETIME_FORMAT: {
    takes: 'date, format',
    says: 'The date written in your own way: YYYY, MM, MMM, D, dddd, HH, mm and so on.',
    example: 'DATETIME_FORMAT("2016-06-08T18:30", "ddd D MMM YYYY, h:mm a")',
    gives: 'Wed 8 Jun 2016, 6:30 pm',
    least: 2,
    most: 2,
    run: withDate((date, [, format]) => written(date, asText(format))),
  },
  DATETIME_PARSE: {
    takes: 'text, [format]',
    says: 'Reads text as a date. The format says how it is written.',
    example: 'DATETIME_PARSE("4 Mar 2017 23:00", "D MMM YYYY HH:mm")',
    gives: '2017-03-04T23:00',
    least: 1,
    most: 2,
    run: ([value, format], { clock }) => {
      const date = isBlank(format) ? momentOf(value) : readAs(asText(value), asText(format), clock())
      return date === null || date === undefined ? date : dateText({ ...date, ahead: 0 })
    },
  },
  SET_TIMEZONE: {
    takes: 'date, time zone',
    says: 'The same moment on the clock of a time zone, for DATETIME_FORMAT.',
    example: 'DATETIME_FORMAT(SET_TIMEZONE("2019-07-10T13:00", "Australia/Sydney"), "M/D/YYYY H:mm")',
    gives: '7/10/2019 23:00',
    least: 2,
    most: 2,
    check: ([, zone]) =>
      zone === undefined || aheadIn(asText(zone), 0) !== undefined
        ? undefined
        : `There is no time zone "${asText(zone)}". Write one such as Asia/Singapore`,
    run: withDate(({ time }, [, zone]) => {
      const ahead = aheadIn(asText(zone), time)
      return ahead === undefined ? undefined : dateText({ time, ahead, hasTime: true })
    }),
  },
  DATESTR: {
    takes: 'date',
    says: 'The day as YYYY-MM-DD.',
    example: 'DATESTR("02/17/2013 7:31:25")',
    gives: '2013-02-17',
    least: 1,
    most: 1,
    run: withDate((date) => written(date, 'YYYY-MM-DD')),
  },
  TIMESTR: {
    takes: 'date',
    says: 'The time as HH:mm:ss.',
    example: 'TIMESTR("02/17/2013 7:31:25")',
    gives: '07:31:25',
    least: 1,
    most: 1,
    run: withDate((date) => written(date, 'HH:mm:ss')),
  },
  YEAR: part('The year.', 'YEAR("2017-02-17")', '2017', (date) => date.getUTCFullYear()),
  MONTH: part('The month, 1 to 12.', 'MONTH("2017-02-17")', '2', (date) => date.getUTCMonth() + 1),
  DAY: part('The day of the month, 1 to 31.', 'DAY("2017-02-17")', '17', (date) => date.getUTCDate()),
  HOUR: part('The hour, 0 to 23.', 'HOUR("2017-02-17T07:31")', '7', (date) => date.getUTCHours()),
  MINUTE: part('The minute, 0 to 59.', 'MINUTE("2017-02-17T07:31")', '31', (date) => date.getUTCMinutes()),
  SECOND: part('The second, 0 to 59.', 'SECOND("2017-02-17T07:31:25")', '25', (date) => date.getUTCSeconds()),
  WEEKDAY: {
    takes: 'date, ["Sunday" or "Monday"]',
    says: 'The day of the week, 0 to 6. The week starts on Sunday if left out.',
    example: 'WEEKDAY("2021-06-09")',
    gives: '3',
    least: 1,
    most: 2,
    run: withDate(({ time }, [, start]) => (new Date(time).getUTCDay() - mondayOr(start) + 7) % 7),
  },
  WEEKNUM: {
    takes: 'date, ["Sunday" or "Monday"]',
    says: 'The week of the year. The first one has 1 January in it.',
    example: 'WEEKNUM("02/17/2013")',
    gives: '8',
    least: 1,
    most: 2,
    run: withDate(({ time }, [, start]) => weekNumber(time, mondayOr(start))),
  },
  WORKDAY: {
    takes: 'date, count, [days off]',
    says: 'The day that is so many working days later, without weekends and days off.',
    example: 'WORKDAY("10/16/20", 10, "2020-10-16, 2020-10-19")',
    gives: '2020-11-02',
    least: 2,
    most: 3,
    run: withDate((date, [, count, off]) => {
      const number = asNumber(count),
        free = daysOff(off)
      if (number === null && isBlank(count)) return null
      if (number === null || free === undefined) return undefined
      const day = addWorkdays(dayOf(date), Math.trunc(number), free)
      return dateText({ time: day * dayLong, ahead: 0, hasTime: false })
    }),
  },
  WORKDAY_DIFF: {
    takes: 'first date, last date, [days off]',
    says: 'How many working days there are from one date to another, with both of them.',
    example: 'WORKDAY_DIFF("10/16/20", "11/02/2020", "2020-10-16, 2020-10-19")',
    gives: '10',
    least: 2,
    most: 3,
    run: withDates((from, to, [, , off]) => {
      const free = daysOff(off)
      return free === undefined ? undefined : workdaysBetween(dayOf(from), dayOf(to), free)
    }),
  },
  IS_BEFORE: {
    takes: 'date, other date',
    says: 'True when the date is earlier than the other one.',
    example: 'IS_BEFORE("2026-01-01", "2026-01-02")',
    gives: 'true',
    least: 2,
    most: 2,
    run: withDates((first, second) => first.time < second.time),
  },
  IS_AFTER: {
    takes: 'date, other date',
    says: 'True when the date is later than the other one.',
    example: 'IS_AFTER("2026-01-01", "2026-01-02")',
    gives: 'false',
    least: 2,
    most: 2,
    run: withDates((first, second) => first.time > second.time),
  },
  IS_SAME: {
    takes: 'date, other date, [unit]',
    says: 'True when both dates are in the same day, month and so on. To the second if the unit is left out.',
    example: 'IS_SAME("2026-01-05", "2026-01-31", "month")',
    gives: 'true',
    least: 2,
    most: 3,
    check: checkUnit(2),
    run: withDates((first, second, [, , unit]) => {
      const size = unitIn(unit)
      return size === undefined ? undefined : startOf(first.time, size) === startOf(second.time, size)
    }),
  },
  TONOW: {
    takes: 'date',
    says: 'How far the date is from now, in words such as 25 days.',
    example: 'TONOW("2020-01-01")',
    least: 1,
    most: 1,
    run: fromNow,
  },
  FROMNOW: {
    takes: 'date',
    says: 'How far now is from the date, in words such as 25 days.',
    example: 'FROMNOW("2020-01-01")',
    least: 1,
    most: 1,
    run: fromNow,
  },
  DAYS: {
    takes: 'later date, earlier date',
    says: 'How many days lie between two dates.',
    example: 'DAYS("2026-03-01", "2026-02-01")',
    gives: '28',
    least: 2,
    most: 2,
    run: withDates((to, from) => dayOf(to) - dayOf(from)),
  },
  ADDDAYS: {
    takes: 'date, days',
    says: 'The day that is so many days later.',
    example: 'ADDDAYS("2026-12-30", 3)',
    gives: '2027-01-02',
    least: 2,
    most: 2,
    run: withDate((date, [, count]) =>
      dateText({ time: date.time + (asNumber(count) ?? 0) * dayLong, ahead: 0, hasTime: false }),
    ),
  },
}
