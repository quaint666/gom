// no requirements in this file: the build tool that writes the Android app's Kotlin from the pages' own words (docs/architecture.md)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { kotlinWords } from '../kotlin/words.js';

const helpers = `const upTo99 = (n: number): string => (n > 99 ? '99+' : String(n));
const same = (name: string): string => \`\${name}!\`;`;
const source = (name: string, body: string): string => `${helpers}\nexport const ${name} = {\n${body}\n};`;
/** The Kotlin for one table, used for both languages. */
const written = (body: string) => kotlinWords({ vi: source('vi', body), en: source('en', body) });

describe('the words', () => {
  it('writes a text as a value and a section as an object, behind one interface for both languages', () => {
    const out = written(`locale: 'vi-VN', common: { you: 'Bạn $5 "x"' },`);
    expect(out['Words.kt']).toContain('interface Words {\n    val locale: String\n    val common: Common\n');
    expect(out['Words.kt']).toContain('interface Common {\n        val you: String\n');
    expect(out['ViWords.kt']).toContain('object ViWords : Words {');
    expect(out['ViWords.kt']).toContain('override val you: String get() = "Bạn \\$5 \\"x\\""');
    expect(out['EnWords.kt']).toContain('object EnWords : Words {');
  });

  it.each([
    ['(n: number) => `${n} tin`', 'n: Int', '"${n} tin"'],
    ['(n: number) => n === 0 ? "a" : "b"', 'n: Int', '(if (n == 0) "a" else "b")'],
    ['(n: number) => `${upTo99(n)}`', 'n: Int', '"${ViWords.upTo99(n)}"'],
    ['(s: number) => `${s / 60} phút`', 's: Int', '"${jsNumber(s.toDouble() / 60)} phút"'],
    ['(a: number, b: number) => a + b > 1 ? "x" : "y"', 'a: Int, b: Int', '(if ((a + b) > 1) "x" else "y")'],
    ['(t: string | null) => `for ${t ?? "it"}`', 't: String?', '"for ${(t ?: "it")}"'],
    ['(made?: string) => made === undefined ? "" : ` ${made}`', 'made: String? = null', '(if (made == null) "" else " ${made}")'],
    ['(name: string) => `To ${name}`.trim()', 'name: String', '"To ${name}".trim()'],
    ['(on: boolean) => on ? "on" : "off"', 'on: Boolean', '(if (on) "on" else "off")'],
  ])('writes %s as a function', (ts, params, kotlin) => {
    const out = written(`f: ${ts},`);
    expect(out['Words.kt']).toContain(`fun f(${params}): String`);
    expect(out['ViWords.kt']).toContain(`override fun f(${params.replace(' = null', '')}): String = ${kotlin}`);
  });

  it('writes a helper used as a text of its own, lists, and a list of records', () => {
    const out = written(`same, days: ['a', 'b'], pair: ['x', 'y'] as [string, string], releases: [{ version: '1', items: ['c'] }],`);
    expect(out['ViWords.kt']).toContain('override fun same(name: String): String = ViWords.same(name)');
    expect(out['ViWords.kt']).toContain('override val days: List<String> get() = listOf("a", "b")');
    expect(out['ViWords.kt']).toContain('listOf(Words.ReleasesItem(version = "1", items = listOf("c")))');
    expect(out['Words.kt']).toContain('class ReleasesItem(val version: String, val items: List<String>)');
  });

  it('gives the English function the Vietnamese one’s parameter names, as an override must', () => {
    const out = kotlinWords({ vi: source('vi', 'f: (_shown: number) => "a",'), en: source('en', 'f: (shown: number) => `${shown}`,') });
    expect(out['EnWords.kt']).toContain('override fun f(shown: Int): String = "${shown}"');
  });

  it.each([
    ['a body with statements', 'f: (n: number) => { return "a"; },'],
    ['a method it does not know', 'f: (n: number) => n.toLocaleString(),'],
    ['a helper it does not know', 'f: (n: number) => other(n),'],
    ['an operator it does not know', 'f: (n: number) => n - 1 > 0 ? "a" : "b",'],
    ['a truthiness test', 'f: (n: number) => n ? "a" : "b",'],
    ['a value that may be undefined, written out', 'f: (made?: string) => `${made}`,'],
    ['a spread', '...more,'],
    ['a number for a text', 'f: 3,'],
  ])('stops the build at %s', (_name, body) => {
    expect(() => written(body)).toThrow(/Words: (vi|en)\.ts:\d+/);
  });

  it.each([
    ['a missing line', 'a: "x", b: "y",', 'a: "x",'],
    ['another kind of line', 'a: "x",', 'a: () => "x",'],
    ['other parameters', 'a: (n: number) => "x",', 'a: (n: string) => "x",'],
  ])('stops the build when English has %s', (_name, vi, en) => {
    expect(() => kotlinWords({ vi: source('vi', vi), en: source('en', en) })).toThrow(/Words: en\.ts.*a|Words: en\.ts.*b/);
  });

  const own = (vi: string, en: string) => `export const vi = {\n${vi}\n};\nexport const en: typeof vi = {\n${en}\n};`;

  it('puts the app’s own words into the section of the same name, in both languages', () => {
    const sources = { vi: source('vi', 'app: { a: "x" },'), en: source('en', 'app: { a: "y" },') };
    const out = kotlinWords(sources, own('app: { b: "chỉ app" },', 'app: { b: "app only" },'));
    expect(out['Words.kt']).toContain('interface App {\n        val a: String\n        val b: String\n');
    expect(out['ViWords.kt']).toContain('"chỉ app"');
    expect(out['EnWords.kt']).toContain('"app only"');
  });

  it('stops the build when a line of the app’s is already the pages’', () => {
    const sources = { vi: source('vi', 'app: { a: "x" },'), en: source('en', 'app: { a: "y" },') };
    expect(() => kotlinWords(sources, own('app: { a: "z" },', 'app: { a: "z" },'))).toThrow(/Words: app\.ts: app\.a is already/);
  });

  it('reads every line of the pages’ own words', () => {
    const out = kotlinWords({ vi: readFileSync('Scripts/strings/vi.ts', 'utf8'), en: readFileSync('Scripts/strings/en.ts', 'utf8') });
    expect(out['ViWords.kt']).toContain('"vi-VN"');
    expect(out['EnWords.kt']).toContain('"en-GB"');
  });
});
