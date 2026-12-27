// The colours of Styles/00-tokens.css as Kotlin. It reads only the forms that file uses; anything else stops the build, so that
// no colour is silently left out or read wrong.
import { file, quoted } from './write.js';

/** Where a custom property is declared: for every pair, for one pair, or as that pair's dark and pure-black overrides. */
type Kind = 'common' | 'pair' | 'lift' | 'black';
interface Block { kind: Kind; pair: string; declarations: Map<string, string> }
/** A token's colours as ARGB hex: light, dark, pure black, and whether the dark one is mixed with black by the depth slider. */
interface Tone { light: string; dark: string; black: string; lifted: boolean }

const DEFAULT_PAIR = 'ngoc';

/** The top-level rules: each selector with everything between its braces. */
function rules(css: string): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  let depth = 0, start = 0, open = 0, selector = '';
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') {
      if (depth++ === 0) { selector = css.slice(start, i).trim().replace(/\s+/g, ' '); open = i + 1; }
    } else if (css[i] === '}') {
      if (--depth === 0) { found.push([selector, css.slice(open, i)]); start = i + 1; }
    }
  }
  return found;
}

function classify(selector: string): { kind: Kind; pair: string } {
  if (selector === ':root') return { kind: 'common', pair: '' };
  const pair = /^(?::root, )?\[data-palette="(\w+)"\]$/.exec(selector);
  if (pair !== null) return { kind: 'pair', pair: pair[1]! };
  for (const [kind, root] of [['lift', ':root:not\\(\\[data-black\\]\\)'], ['black', ':root\\[data-black\\]']] as const) {
    const part = new RegExp(`^${root}(?: ?\\[data-palette="(\\w+)"\\])?$`);
    const parts = selector.split(', ').map((p) => part.exec(p));
    if (parts.every((p) => p !== null)) return { kind, pair: parts.find((p) => p[1] !== undefined)?.[1] ?? DEFAULT_PAIR };
  }
  throw new Error(`Colours: a custom property under a selector the generator does not know: ${selector}`);
}

function blocks(css: string): Block[] {
  return rules(css.replace(/\/\*[\s\S]*?\*\//g, '')).flatMap(([selector, body]) => {
    if (!/(^|[;{\s])--[\w-]+\s*:/.test(body)) return [];
    // A rule nested in :root sets only color-scheme; a token there would be lost.
    const flat = body.replace(/[^;{}]*\{[^{}]*\}/g, (nested) => {
      if (/--[\w-]+\s*:/.test(nested)) throw new Error(`Colours: a custom property in a nested rule of ${selector}`);
      return '';
    });
    const declarations = new Map([...flat.matchAll(/(?:^|;)\s*--([\w-]+)\s*:\s*([^;]+)/g)].map((m) => [m[1]!, m[2]!.trim()]));
    return [{ ...classify(selector), declarations }];
  });
}

/** `#RRGGBB` or `rgb(r g b / a)` as AARRGGBB; null for anything else. */
function argb(value: string): string | null {
  const hex = /^#([0-9a-fA-F]{6})$/.exec(value);
  if (hex !== null) return `FF${hex[1]!.toUpperCase()}`;
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ (0?\.\d+|1)\)$/.exec(value);
  if (rgb === null) return null;
  return [Math.round(Number(rgb[4]) * 255), Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function tone(name: string, value: string, lift: Map<string, string>, black: Map<string, string>, used: Set<string>): Tone {
  const refuse = (): never => { throw new Error(`Colours: cannot read --${name}: ${value}`); };
  const colour = (text: string): string => argb(text) ?? refuse();
  const pair = /^light-dark\((.+?), (var\(.+\)|[^()]+|rgb\([^()]*\))\)$/.exec(value);
  if (pair === null) { const same = colour(value); return { light: same, dark: same, black: same, lifted: false }; }
  const light = colour(pair[1]!);
  const override = /^var\(--(black-[\w-]+), (.+)\)$/.exec(pair[2]!);
  if (override === null) { const dark = colour(pair[2]!); return { light, dark, black: dark, lifted: false }; }
  const [, variable, fallback] = override as unknown as [string, string, string];
  used.add(variable);
  const mixed = lift.get(variable);
  const depth = mixed === undefined ? null : /^color-mix\(in srgb, (#[0-9a-fA-F]{6}) var\(--lift\), #000\)$/.exec(mixed) ?? refuse();
  const dark = colour(depth === null ? fallback : depth[1]!);
  const pure = black.get(variable);
  return { light, dark, black: pure === undefined ? dark : colour(pure), lifted: depth !== null };
}

const camel = (name: string): string => name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
const literal = (hex: string): string => `0x${hex}.toInt()`;
function written(t: Tone): string {
  const colours = t.lifted || t.black !== t.dark ? [t.light, t.dark, ...(t.black === t.dark ? [] : [t.black])] : t.dark === t.light ? [t.light] : [t.light, t.dark];
  return `Tone(${colours.map(literal).join(', ')}${t.lifted ? ', lifted = true' : ''})`;
}

/** The stylesheet's tokens: those the same in every pair, the names each pair has, and each pair's own. */
function tokens(css: string): { commonTones: Array<readonly [string, Tone]>; names: string[]; tones: Array<readonly [string, Array<readonly [string, Tone]>]> } {
  const all = blocks(css);
  const of = (kind: Kind, pair: string): Map<string, string> => new Map(all.filter((b) => b.kind === kind && b.pair === pair).flatMap((b) => [...b.declarations]));
  // --lift is the slider's depth, not a colour: its default is theme.ts's.
  const common = [...of('common', '')].filter(([name]) => name !== 'lift');
  const commonTones = common.map(([name, value]) => [name, tone(name, value, new Map(), new Map(), new Set())] as const);
  const pairs = [...new Set(all.filter((b) => b.kind !== 'common').map((b) => b.pair))];
  const names = [...of('pair', pairs[0] ?? DEFAULT_PAIR).keys()];
  if (names.length === 0 || commonTones.length === 0) throw new Error('Colours: the stylesheet has no tokens');
  const tones = pairs.map((pair) => {
    const own = of('pair', pair), lift = of('lift', pair), black = of('black', pair), used = new Set<string>();
    const missing = [...names.filter((n) => !own.has(n)), ...[...own.keys()].filter((n) => !names.includes(n))];
    if (missing.length > 0) throw new Error(`Colours: the pair ${pair} differs from ${pairs[0]} in ${missing.join(', ')}`);
    const read = names.map((name) => [name, tone(name, own.get(name)!, lift, black, used)] as const);
    const unused = [...lift.keys(), ...black.keys()].filter((v) => !used.has(v));
    if (unused.length > 0) throw new Error(`Colours: no token of ${pair} uses ${unused.join(', ')}`);
    return [pair, read] as const;
  });
  return { commonTones, names, tones };
}

/**
 * The colours of the Android app's opening screen (SET-17), as resources, by each pair's code: the page's, light and dark, and the
 * buttons', which stand behind the mark.
 */
export function splashColours(css: string): Record<string, string> {
  const { tones } = tokens(css);
  const of = (mode: 'light' | 'dark'): string => [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<!-- Written by the build from Styles/00-tokens.css (src/Gom.Web/kotlin). -->',
    '<resources>',
    ...tones.flatMap(([pair, read]) => ['bg', 'btn'].map((name) => {
      const tone = read.find(([n]) => n === name)?.[1];
      if (tone === undefined) throw new Error(`Colours: the pair ${pair} has no --${name}`);
      return `    <color name="splash_${name}_${pair}">#${tone[mode]}</color>`;
    })),
    '</resources>',
    '',
  ].join('\n');
  return { 'values/splash.xml': of('light'), 'values-night/splash.xml': of('dark') };
}

export function kotlinColours(css: string): string {
  const { commonTones, names, tones } = tokens(css);
  return file('Styles/00-tokens.css', [
    '/** One colour pair\'s whole set, by the stylesheet\'s names. */',
    `class PairColours(\n${names.map((n) => `    val ${camel(n)}: Tone,`).join('\n')}\n)`,
    '',
    'object Colours {',
    '    /** The same in every pair. */',
    ...commonTones.map(([name, t]) => `    val ${camel(name)} = ${written(t)}`),
    '',
    '    /** By the pair\'s code (Lists.palettes). */',
    '    val pairs: Map<String, PairColours> = mapOf(',
    ...tones.map(([pair, read]) => `        ${quoted(pair)} to PairColours(\n${read.map(([name, t]) => `            ${camel(name)} = ${written(t)},`).join('\n')}\n        ),`),
    '    )',
    '}',
    '',
  ].join('\n'));
}
