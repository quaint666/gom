// Every file the Android module gets, by name.
import { kotlinColours } from './colours.js';
import { kotlinLists } from './lists.js';

export const generated = (sources: { tokens: string }): Record<string, string> => ({
  'Colours.kt': kotlinColours(sources.tokens),
  'Lists.kt': kotlinLists(),
});
