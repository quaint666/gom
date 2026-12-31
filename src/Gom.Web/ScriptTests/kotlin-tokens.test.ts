// no requirements in this file: the build tool that writes the Android app's Kotlin from the pages' own sources (docs/architecture.md)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { kotlinColours, splashColours } from '../kotlin/colours.js';
import { kotlinLists } from '../kotlin/lists.js';

// Vitest gives an imported stylesheet as nothing, so it is read from the disk.
const tokens = readFileSync('Styles/00-tokens.css', 'utf8');

const small = `
/* a comment with a { brace */
:root { color-scheme: light dark; &:has(> meta) { color-scheme: dark; } --on-btn: #FFFFFF; --shadow: rgb(0 0 0 / .22); --lift: 72%; }
:root, [data-palette="ngoc"] { --bg: light-dark(#F5ECDC, var(--black-bg, #101818)); --text: light-dark(#26231F, var(--black-text, #F0F4F1)); --btn: #2F6F66; }
[data-palette="la"] { --bg: light-dark(#F5ECDC, var(--black-bg, #111810)); --text: light-dark(#26231F, var(--black-text, #F1F4ED)); --btn: #3D6B35; }
:root:not([data-black]), :root:not([data-black]) [data-palette="ngoc"] { --black-bg: color-mix(in srgb, #101819 var(--lift), #000); }
:root:not([data-black])[data-palette="la"], :root:not([data-black]) [data-palette="la"] { --black-bg: color-mix(in srgb, #111810 var(--lift), #000); }
:root[data-black], :root[data-black] [data-palette="ngoc"] { --black-bg: #000000; --black-text: #F0F4F2; }
:root[data-black][data-palette="la"], :root[data-black] [data-palette="la"] { --black-bg: #000001; --black-text: #F1F4ED; }
body { margin: 0; }
`;

describe('the colours', () => {
  it('writes each token with its light, dark and pure-black colour, and which dark one the depth slider mixes', () => {
    const kotlin = kotlinColours(small);
    expect(kotlin).toContain('val onBtn = Tone(0xFFFFFFFF.toInt())');
    expect(kotlin).toContain('val shadow = Tone(0x38000000.toInt())');
    expect(kotlin).toContain('"ngoc" to PairColours(\n            bg = Tone(0xFFF5ECDC.toInt(), 0xFF101819.toInt(), 0xFF000000.toInt(), lifted = true),');
    expect(kotlin).toContain('text = Tone(0xFF26231F.toInt(), 0xFFF0F4F1.toInt(), 0xFFF0F4F2.toInt()),');
    expect(kotlin).toContain('btn = Tone(0xFF3D6B35.toInt()),');
    expect(kotlin).not.toContain('val lift');
  });

  it('writes each pair\u2019s page and button colour for the app\u2019s opening screen, light and dark', () => {
    const res = splashColours(small);
    expect(res['values/splash.xml']).toContain('<color name="splash_bg_ngoc">#FFF5ECDC</color>');
    expect(res['values/splash.xml']).toContain('<color name="splash_btn_la">#FF3D6B35</color>');
    expect(res['values-night/splash.xml']).toContain('<color name="splash_bg_la">#FF111810</color>');
    expect(res['values-night/splash.xml']).toContain('<color name="splash_btn_ngoc">#FF2F6F66</color>');
  });

  it.each([
    ['a value it cannot read', small.replace('--on-btn: #FFFFFF', '--on-btn: oklch(1 0 0)'), 'on-btn'],
    ['a selector it does not know', `${small}\n.pane { --bg: #000000; }`, '.pane'],
    ['a token in a media query', `${small}\n@media print { :root { --bg: #000000; } }`, '@media'],
    ['a pair missing a token', small.replace('--btn: #3D6B35;', ''), 'la'],
    ['a black colour no token uses', small.replace('--black-bg: #000001;', '--black-bg: #000001; --black-edge: #000000;'), 'black-edge'],
  ])('stops the build at %s', (_name, css, said) => {
    expect(() => kotlinColours(css)).toThrow(said);
  });

  it('reads the pages’ own stylesheet: five pairs', () => {
    const kotlin = kotlinColours(tokens);
    expect([...kotlin.matchAll(/"(\w+)" to PairColours/g)].map((m) => m[1])).toEqual(['ngoc', 'la', 'troi', 'man', 'nghe', 'son']);
  });
});

describe('the lists', () => {
  const kotlin = kotlinLists();

  it('writes the pairs, the backgrounds and the dark depth as the pages have them', () => {
    expect(kotlin).toContain('val palettes: List<String> = "ngoc la troi man nghe son".split(" ")');
    expect(kotlin).toContain('val patterns: List<String> = "plain men tiles terrazzo chanh nonla banhchung drum lotus blossom dao rice lixi".split(" ")');
    expect(kotlin).toContain('const val LIFT_DEFAULT = 72');
    expect(kotlin).toContain('const val LIFT_MIN = 40');
    expect(kotlin).toContain('const val LIFT_MAX = 100');
  });

  it('writes the emoji by group, and the stickers the panel offers', () => {
    expect(kotlin).toContain('Group("smileys", "😀 😃 ');
    expect(kotlin).toContain('Group("smileys", "1f600 1f603 ');
    const stickers = kotlin.slice(kotlin.indexOf('val stickerPacks'));
    expect(stickers).not.toContain('1f1e7_1f1fb');   // the same picture as another flag: not offered
    expect(stickers).toContain('1f1f3_1f1f4');
  });
});
