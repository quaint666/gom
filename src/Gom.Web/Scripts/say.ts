import { en } from './strings/en.js';
import { vi, type Strings } from './strings/vi.js';

export type Language = 'vi' | 'en';
/** Each language named in itself, for the choice in Settings. */
export const LANGUAGES: ReadonlyArray<readonly [Language, string]> = [['vi', 'Tiếng Việt'], ['en', 'English']];

const KEY = 'gom-language';

/** The pages (`data-page`) that take a language named in their address, so that the app can show them in the person's own (PLT-40). */
const NAMED_PAGES = ['privacy', 'terms', 'deleteaccount', 'help', 'whatsnew'];
const PARAMETER = 'lang';

/** The language this page's address names (`?lang=en`), on a page that takes one; else null. */
function namedLanguage(): Language | null {
  if (typeof document === 'undefined' || !NAMED_PAGES.includes(document.body?.dataset['page'] ?? '')) return null;
  const named = new URLSearchParams(location.search).get(PARAMETER);
  return named === 'vi' || named === 'en' ? named : null;
}

/** A link from one of those pages to another, keeping the language this page's address names (PLT-40). */
export function keepLanguage(path: string): string {
  const named = namedLanguage();
  return named === null ? path : `${path}?${PARAMETER}=${named}`;
}

/**
 * The language of this page: the person's choice as this device last heard it (Settings, or their account on signing in); with
 * none, English for a browser set to English, else Vietnamese.
 */
export function chosenLanguage(stored: () => string | null = () => localStorage.getItem(KEY), browser = navigator.language): Language {
  try { const s = stored(); if (s === 'vi' || s === 'en') return s; } catch { /* storage off: fall through */ }
  return browser.toLowerCase().startsWith('en') ? 'en' : 'vi';
}

/** Remembers the language the person chose for the next page this device opens; it also wins over one this page's address names. */
export function rememberLanguage(language: Language): void {
  if (namedLanguage() !== null) {
    const address = new URL(location.href);
    address.searchParams.delete(PARAMETER);
    history.replaceState(history.state, '', address);
  }
  try { localStorage.setItem(KEY, language); } catch { /* not remembered: the account's choice still wins on the next sign-in */ }
}

export const language: Language = namedLanguage() ?? chosenLanguage();

/** The words the pages use (`say.chat.offline`), in this page's language. */
export const say: Strings = language === 'en' ? en : vi;

/** A page's title: "Cài đặt · Gom", or just "Gom". */
export function pageTitle(page: string, words: Strings = say): string {
  const title = (words.titles as Record<string, string | undefined>)[page];
  return title === undefined ? 'Gom' : `${title} · Gom`;
}
