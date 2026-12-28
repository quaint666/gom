// Every file the Android module gets, by name: what it compiles, and what its unit tests run.
import * as app from '../Scripts/strings/app.js';
import { en } from '../Scripts/strings/en.js';
import * as groups from '../Scripts/strings/groups.js';
import * as reports from '../Scripts/strings/reports.js';
import { vi } from '../Scripts/strings/vi.js';
import { kotlinColours, splashColours } from './colours.js';
import { kotlinLists } from './lists.js';
import { kotlinPatterns } from './patterns.js';
import { kotlinSamples } from './samples.js';
import { translateWords } from './words.js';

/** The words as the app has them: the pages' with its own put in. */
function both(pages: object, own: object): object {
  const out: Record<string, unknown> = { ...pages };
  for (const [key, value] of Object.entries(own)) out[key] = key in out ? both(out[key] as object, value as object) : value;
  return out;
}

export function generated(sources: { tokens: string; vi: string; en: string; app: string; groups: string; reports: string; patterns: Record<string, string> }): { main: Record<string, string>; test: Record<string, string>; res: Record<string, string> } {
  const words = translateWords({ vi: sources.vi, en: sources.en }, sources.app, sources.groups, sources.reports);
  return {
    res: splashColours(sources.tokens),
    main: { 'Colours.kt': kotlinColours(sources.tokens), 'Lists.kt': kotlinLists(), 'Patterns.kt': kotlinPatterns(sources.patterns), ...words.files },
    test: { 'ViWordsSamplesTest.kt': kotlinSamples('vi', words.vi, both(vi, { ...app.vi, groupKeys: groups.vi, reports: reports.vi })),
      'EnWordsSamplesTest.kt': kotlinSamples('en', words.vi, both(en, { ...app.en, groupKeys: groups.en, reports: reports.en })) },
  };
}
