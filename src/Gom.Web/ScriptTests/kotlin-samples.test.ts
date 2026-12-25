// no requirements in this file: the Kotlin unit tests the build writes to compare the app's words with the pages' (docs/architecture.md)
import { describe, expect, it } from 'vitest';
import { kotlinSamples } from '../kotlin/samples.js';
import { translateWords } from '../kotlin/words.js';

const words = {
  you: 'Bạn',
  days: ['a', 'b'],
  releases: [{ version: '1', items: ['c'] }],
  lasts: (seconds: number) => `${seconds / 60}`,
  since: (made?: string) => (made === undefined ? 'no' : ` ${made}`),
  chat: { left: (who: string | null) => `${who} left` },
};
const source = `export const vi = {
  you: 'Bạn', days: ['a', 'b'], releases: [{ version: '1', items: ['c'] }],
  lasts: (seconds: number) => \`\${seconds / 60}\`,
  since: (made?: string) => (made === undefined ? 'no' : \` \${made}\`),
  chat: { left: (who: string | null) => \`\${who} left\` },
};`;
const model = translateWords({ vi: source, en: source.replace('const vi', 'const en') }).vi;

describe('the sample outputs', () => {
  const test = kotlinSamples('vi', model, words);

  it('expects of each text what the page shows', () => {
    expect(test).toContain('class ViWordsSamplesTest');
    expect(test).toContain('assertEquals("Bạn", ViWords.you)');
    expect(test).toContain('assertEquals(listOf("a", "b"), ViWords.days)');
    expect(test).toContain('assertEquals(listOf(listOf("1", listOf("c"))), ViWords.releases.map { listOf(it.version, it.items) })');
  });

  it('expects of each function what the TypeScript one gives for the same arguments', () => {
    expect(test).toContain('assertEquals("30", ViWords.lasts(1800))');
    expect(test).toContain('assertEquals("1.5", ViWords.lasts(90))');
    expect(test).toContain('assertEquals("no", ViWords.since(null))');
    expect(test).toContain('assertEquals(" Mai", ViWords.since("Mai"))');
    expect(test).toContain('assertEquals("null left", ViWords.chat.left(null))');
  });
});
