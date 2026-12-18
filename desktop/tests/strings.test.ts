import { describe, expect, it } from 'vitest';
import { STRINGS, pickLanguage } from '../src/strings.js';

describe('pickLanguage', () => {
  it('PLT-27: is Vietnamese for a Vietnamese computer, and English otherwise', () => {
    for (const locale of ['vi', 'vi-VN', 'VI']) expect(pickLanguage(locale, undefined)).toBe('vi');
    for (const locale of ['en-US', 'de', 'fr-FR', '']) expect(pickLanguage(locale, undefined)).toBe('en');
  });

  // no requirement: a run for testing, from the environment
  it('lets GOM_LANGUAGE decide, when it is vi or en', () => {
    expect(pickLanguage('en-US', 'vi')).toBe('vi');
    expect(pickLanguage('vi-VN', 'en')).toBe('en');
    expect(pickLanguage('vi-VN', 'de')).toBe('vi');
    expect(pickLanguage('en-US', '')).toBe('en');
  });
});

describe('the app\'s words', () => {
  it('PLT-27: are all said, in both languages, with what the person needs to know about the tray', () => {
    for (const language of ['vi', 'en'] as const) {
      const s = STRINGS[language];
      for (const [key, value] of Object.entries(s)) {
        const words: string[] = typeof value === 'string' ? [value] : Object.values(value as Record<string, string>);
        for (const w of words) expect(w.trim(), `${language}.${key}`).not.toBe('');
      }
      expect(s.closeDetail).toContain('AppIndicator');
      expect(Object.keys(s.setupErrors).sort()).toEqual(['empty', 'insecure', 'invalid']);
    }
  });
});
