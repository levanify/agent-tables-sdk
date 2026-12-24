import { type Language, language, languageFor, languages, say, speakIn } from '@agent-tables/react'
import type { ReactNode } from 'react'

const place = 'agent-tables language'
/** What this person chose in this browser. A page inside another site may not read that, and then has no choice. */
function kept(): Language | undefined {
  try {
    const id = localStorage.getItem(place)
    return languages.find((one) => one.id === id)?.id
  } catch {
    return undefined
  }
}
const chosen = (): Language => kept() ?? languageFor(navigator.languages)

/** Speaks the language that was chosen here, or else the first one that the browser asks for. */
export async function speakHere(): Promise<void> {
  try {
    await speakIn(chosen(), navigator.languages)
  } catch {
    // English is in the code, so a list of words that does not come leaves a page that works.
    await speakIn('en', navigator.languages)
  }
  document.documentElement.lang = language()
}
export function LanguageChoice(): ReactNode {
  return (
    <select
      className="ao-input aw-language"
      aria-label={say('Language')}
      defaultValue={chosen()}
      onChange={(event) => {
        localStorage.setItem(place, event.currentTarget.value)
        location.reload()
      }}
    >
      {languages.map(({ id, name }) => (
        <option key={id} value={id} lang={id}>
          {name}
        </option>
      ))}
    </select>
  )
}
