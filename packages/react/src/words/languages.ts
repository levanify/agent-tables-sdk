import { speak, type Words } from './say.ts'

/** Each list is loaded only when somebody chooses its language. */
const lists = {
  en: { name: 'English', load: async () => ({ default: {} }) },
  es: { name: 'Español', load: () => import('./es.json') },
  fr: { name: 'Français', load: () => import('./fr.json') },
  de: { name: 'Deutsch', load: () => import('./de.json') },
  'pt-BR': { name: 'Português (Brasil)', load: () => import('./pt-BR.json') },
  ja: { name: '日本語', load: () => import('./ja.json') },
  'zh-Hans': { name: '简体中文', load: () => import('./zh-Hans.json') },
  vi: { name: 'Tiếng Việt', load: () => import('./vi.json') },
} satisfies Record<string, { readonly name: string; readonly load: () => Promise<{ readonly default: Words }> }>
export type Language = keyof typeof lists

/** The languages that the editor speaks, under their own names. */
export const languages = Object.entries(lists).map(([id, { name }]) => ({ id: id as Language, name }))

/** The language and its script, because who reads traditional Chinese may not read simplified. */
function kindOf(tag: string): string | undefined {
  try {
    const { language, script } = new Intl.Locale(tag).maximize()
    return `${language}-${script}`
  } catch {
    // Some browsers on servers ask for things like en-US@posix.
    return undefined
  }
}
/** The first language that a reader asks for and the editor speaks. Pass `navigator.languages`. */
export const languageFor = (asked: readonly string[]): Language =>
  asked.flatMap((tag) => languages.find(({ id }) => kindOf(id) === kindOf(tag))?.id ?? []).at(0) ?? 'en'

/**
 * Loads the words of a language and speaks it. Dates and numbers follow the reader's own kind of that language, so
 * British readers get British dates.
 */
export async function speakIn(chosen: Language, asked: readonly string[] = []): Promise<void> {
  const own = asked.find((tag) => kindOf(tag) === kindOf(chosen)) ?? chosen
  speak(own, (await lists[chosen].load()).default)
}
