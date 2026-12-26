// Every file the Android module gets, by name: what it compiles, and what its unit tests run.
import { en } from '../Scripts/strings/en.js';
import { vi } from '../Scripts/strings/vi.js';
import { kotlinColours } from './colours.js';
import { kotlinLists } from './lists.js';
import { kotlinPatterns } from './patterns.js';
import { kotlinSamples } from './samples.js';
import { translateWords } from './words.js';

export function generated(sources: { tokens: string; vi: string; en: string; patterns: Record<string, string> }): { main: Record<string, string>; test: Record<string, string> } {
  const words = translateWords({ vi: sources.vi, en: sources.en });
  return {
    main: { 'Colours.kt': kotlinColours(sources.tokens), 'Lists.kt': kotlinLists(), 'Patterns.kt': kotlinPatterns(sources.patterns), ...words.files },
    test: { 'ViWordsSamplesTest.kt': kotlinSamples('vi', words.vi, vi), 'EnWordsSamplesTest.kt': kotlinSamples('en', words.vi, en) },
  };
}
