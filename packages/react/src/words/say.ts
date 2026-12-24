/** A text that goes with a count, in the forms that Intl.PluralRules names for the language. */
type Forms = Readonly<Partial<Record<Intl.LDMLPluralRule, string>>>
/** The texts of one language. The key is the English text, and of a text with a count the English one for many. */
export type Words = Readonly<Record<string, string | Forms>>

// One language for the whole page. It is chosen before the first render, so nothing has to listen for another one.
let spoken = 'en-US',
  words: Words = {},
  plurals = new Intl.PluralRules(spoken)

/** Sets the language of the page. Call it before the first render, and load the page again for another language. */
export function speak(language: string, list: Words = {}): void {
  spoken = language
  words = list
  plurals = new Intl.PluralRules(language)
}
/** The language of the page, for dates and numbers that it shows. */
export const language = (): string => spoken

type PlaceIn<Text> = Text extends `${string}{${infer Place}}${infer Rest}` ? Place | PlaceIn<Rest> : never
type Places<Place extends string> = [Place] extends [never] ? [] : [places: Readonly<Record<Place, string | number>>]
/** Only a text that stands in the code, because "pnpm words" has to find it there. */
type Literal<Text extends string> = string extends Text ? never : Text

const written = (value: string | number): string => (typeof value === 'number' ? value.toLocaleString(spoken) : value)
const filled = (text: string, places: Readonly<Record<string, string | number>> = {}): string =>
  text.replace(/\{(\w+)\}/g, (place, name: string) => written(places[name] ?? place))
const found = (text: string): string => {
  const mine = words[text]
  return typeof mine === 'string' ? mine : text
}

/**
 * The text in the language of the page, or in English while nobody has translated it. A number in it is written the
 * way of the language, so give one that is a name, such as the number of a record, as text.
 */
export const say = <Text extends string>(text: Literal<Text>, ...[places]: Places<PlaceIn<Text>>): string =>
  filled(found(text), places)

/** Like `say`, for a text that changes with a count, such as sayCount(2, '{count} record', '{count} records'). */
export function sayCount<One extends string, Many extends string>(
  count: number,
  one: Literal<One>,
  many: Literal<Many>,
  ...[places]: Places<Exclude<PlaceIn<One | Many>, 'count'>>
): string {
  const mine = words[many],
    form = typeof mine === 'object' ? (mine[plurals.select(count)] ?? mine.other) : undefined
  return filled(form ?? (count === 1 ? one : many), { ...places, count })
}

/** A moment, in the way of the language. */
export const sayWhen = (
  at: string,
  how: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string => new Date(at).toLocaleString(spoken, how)

/** Names after each other, such as “Ada, Bo and Cy”, or with “or” in between. */
export const sayList = (names: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction'): string =>
  new Intl.ListFormat(spoken, { type }).format(names)

/** Looks up a text that the engine or the server made. Those speak English, because programs read them too. */
export const sayHeard = (text: string): string => found(text)
